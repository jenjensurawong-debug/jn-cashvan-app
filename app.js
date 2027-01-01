/* J&N Cash Van: tablet app. All records live on the server; this file keeps a copy for offline use and a queue of unsent bills. */
(() => {
'use strict';
const CFG = window.CV_CONFIG, DEMO = window.CV_DEMO || null;
const CASH = 'เงินสด', TRANSFER = 'โอน', CREDIT = 'เครดิต', CHEQUE = 'เช็ค', OK = 'ปกติ';

/* ---------- small tools ---------- */
const $ = (s, el) => (el || document).querySelector(s);
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const money = n => { const v = r2(+n || 0); return v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
const bkk = ms => new Date((ms === undefined ? Date.now() : ms) + 7 * 36e5).toISOString();       // Bangkok clock, whatever the tablet is set to
const today = () => bkk().slice(0, 10);
const addDays = (k, n) => new Date(Date.parse(k) + n * 864e5).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thDate = (k, noYear) => { if (!k) return ''; const p = k.split('-'); return +p[2] + ' ' + MON[p[1] - 1] + (noYear ? '' : ' ' + (+p[0] + 543)); };
const rnd = n => { const a = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', b = crypto.getRandomValues(new Uint8Array(n)); return [...b].map(x => a[x % a.length]).join(''); };
const uid = p => p + Date.now().toString(36).toUpperCase() + rnd(4);
const mem = {};
const LS = {      // falls back to memory where storage is blocked
  get(k) { try { return JSON.parse(localStorage.getItem('cv:' + k)); } catch (e) { return k in mem ? JSON.parse(mem[k]) : null; } },
  set(k, v) { const s = JSON.stringify(v); try { localStorage.setItem('cv:' + k, s); return true; } catch (e) { mem[k] = s; return false; } },
  del(k) { delete mem[k]; try { localStorage.removeItem('cv:' + k); } catch (e) {} }
};
const I = {
  sell: '<path d="M4 5h2l2.2 10.5h9.6L20 8H7"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="16.5" cy="19.5" r="1.4"/>', mine: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  credit: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.2l3.4 2"/>', stock: '<path d="M2.5 7h11v10h-11zM13.5 10.5h4.2l3.8 3.6V17h-8z"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  day: '<path d="M4 9.5 12 4l8 5.5M5.5 10v8M10 10v8M14 10v8M18.500 10v8M3.500 20h17"/>', find: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M12 3l7.5 3v5.500c0 4.500-3 8-7.500 9.500-4.500-1.500-7.500-5-7.500-9.500V6z"/><path d="m8.500 12 2.500 2.500 4.500-5"/>',
  mail: '<path d="M3.500 6h17v12h-17zM4 7l8 6 8-6"/>', chat: '<path d="M12 4c5 0 9 3 9 7s-4 7-9 7c-.6 0-1.200 0-1.800-.1L6 21v-4c-1.900-1.300-3-3.500-3-6 0-4 4-7 9-7z"/>', cam: '<path d="M4 8h3.500L9 5.500h6L16.500 8H20v11H4z"/><circle cx="12" cy="13" r="3.200"/>'
};
const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); };

/* ---------- state ---------- */
/** Test mode ('admin' or 'seller'), chosen by an admin. The server then uses a separate Sheet; copies and the queue on this tablet are kept apart too. */
const TEST = DEMO ? null : LS.get('test'), K = (k, email) => k + ':' + email + (TEST ? ':test' : '');
const setTest = v => { if (v) LS.set('test', v); else LS.del('test'); location.reload(); };
const S = { ses: null, boot: null, out: [], bad: [], tab: 'sell', cust: null, cart: [], find: '', kind: '', per: 'day', at: today(), range: null, syncing: false, online: navigator.onLine, dayAt: today(), day: null, slips: [], count: null, open: false, busy: false };
const me = () => S.boot && S.boot.user;
const saveBoot = () => { if (me()) LS.set(K('boot', me().email), S.boot); };
const saveOut = () => {
  if (!me()) return true;
  const a = LS.set(K('out', me().email), S.out), b = LS.set(K('bad', me().email), S.bad);
  return a && b;
};

/* ---------- server ---------- */
class ApiError extends Error { constructor(m, code) { super(m); this.code = code; } }
async function post(body) {
  if (!CFG.API_URL) throw new ApiError('ยังไม่ได้ตั้งค่าที่อยู่เซิร์ฟเวอร์', 'ERR');
  const c = new AbortController(), t = setTimeout(() => c.abort(), 60000);
  try { const r = await fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: c.signal }); return await r.json(); }
  catch (e) { throw new ApiError('เชื่อมต่ออินเทอร์เน็ตไม่ได้ กรุณาลองอีกครั้งเมื่อมีสัญญาณ', 'NET'); }
  finally { clearTimeout(t); }
}
async function api(fn, ...args) {
  const who = S.ses && S.ses.email;
  let r;
  try { r = await (DEMO ? DEMO.post : post)({ fn, args, test: TEST || undefined, ses: S.ses && S.ses.s, token: S.token }); S.online = true; }
  catch (e) { if (e.code === 'NET') { S.online = false; paintNet(); } throw e; }
  if ((S.ses && S.ses.email) !== who) throw new ApiError('เปลี่ยนผู้ใช้แล้ว', 'GONE');
  if (r.ses) { S.token = null; S.ses = { s: r.ses, exp: r.sesExp, email: fn === 'boot' && r.ok ? r.result.user.email : who }; LS.set('ses', S.ses); }
  if (r.ok && fn === 'boot' && (r.result.test || '') !== (TEST || '')) { setTest(null); throw new ApiError('ออกจากโหมดทดสอบแล้ว', 'GONE'); }
  if (r.ok) return r.result;
  if (r.code === 'AUTH') { S.ses = null; S.token = null; LS.del('ses'); if (TEST) setTest(null); gate('กรุณาเข้าสู่ระบบอีกครั้ง ข้อมูลที่ยังไม่ได้ส่งยังอยู่ในแท็บเล็ต'); }
  if (r.code === 'DENIED') { wipe(); gate(r.error); }
  throw new ApiError(r.error || 'เกิดข้อผิดพลาด', r.code || 'ERR');
}

/** Customer and sales copies leave the tablet at sign-out. Unsent bills stay until they are sent. */
function wipe() {
  const email = (me() && me().email) || (S.ses && S.ses.email);
  if (email) { LS.del('boot:' + email); LS.del('boot:' + email + ':test'); if (!S.out.length) LS.del(K('out', email)); if (!S.bad.length) LS.del(K('bad', email)); }
  LS.del('ses'); if (TEST) setTimeout(() => setTest(null));
  Object.assign(S, { ses: null, token: null, boot: null, out: [], bad: [], tab: 'sell', cust: null, cart: [], find: '', range: null, day: null, slips: [], count: null, open: false, checks: null, checkErr: '' });
}

function useBoot(b, fresh) {
  S.boot = b;
  if (fresh) { S.out = LS.get(K('out', b.user.email)) || []; S.bad = LS.get(K('bad', b.user.email)) || []; }
  saveBoot();
}
async function refresh() {
  try { const b = await api('boot'); useBoot(b); S.range = null; if (S.tab !== 'day' && S.tab !== 'check' && !S.count && !$('dialog[open]') && document.activeElement.tagName !== 'INPUT') render(); else paintNet(); }
  catch (e) { paintNet(); }
}

/** Send queued bills and emails in order. Network trouble keeps them queued; a refusal moves the bill to the problem list. */
async function flush() {
  if (S.syncing || !S.out.length || !me() || !(S.ses || S.token)) return;
  S.syncing = true; paintNet();
  try {
    while (S.out.length) {
      const o = S.out[0];
      try {
        if (o.type === 'sale') {
          const r = await api('sale', o.p);
          mergeBill(r.bill); if (r.customer) mergeCust(r.customer, o.view.custId); S.boot.stock = r.stock; if (r.trips) S.boot.trips = r.trips;
          if (S.last && S.last.bill === r.bill.bill) S.last = r.bill;
        } else if (o.type === 'clock') S.boot.clock = await api('clock', o.p);
        else await api('emailReceipt', o.bill, o.to);
        S.out.shift();
      } catch (e) {
        if (e.code !== 'BAD') throw e;
        S.out.shift(); S.bad.push({ ...o, error: e.message }); toast('ส่งไม่ผ่าน: ' + e.message);
      }
      saveOut(); saveBoot();
    }
  } catch (e) { /* stays queued */ }
  S.syncing = false; paintNet();
}
setInterval(() => { if (navigator.onLine) flush(); }, 20000);
addEventListener('online', () => { S.online = true; paintNet(); flush(); });
addEventListener('offline', () => { S.online = false; paintNet(); });

function mergeBill(b) { const L = S.boot.history.bills, i = L.findIndex(x => x.bill === b.bill); if (i >= 0) L[i] = b; else L.push(b); if (S.range) { const j = S.range.bills.findIndex(x => x.bill === b.bill); if (j >= 0) S.range.bills[j] = b; }
  S.boot.credits = S.boot.credits.filter(x => x.bill !== b.bill).concat(b.status === OK && b.owed > 0 ? [b] : []); }
function mergeCust(c, localId) { S.boot.customers = S.boot.customers.filter(x => x.id !== c.id && x.id !== localId).concat(c); if (S.cust && (S.cust.id === c.id || S.cust.id === localId)) S.cust = c; }

/* ---------- views of data = server copy + unsent queue ---------- */
const waiting = () => S.out.filter(o => o.type === 'sale');
const bills = () => { const have = new Set(S.boot.history.bills.map(b => b.bill)); return S.boot.history.bills.concat(waiting().filter(o => !have.has(o.view.bill)).map(o => o.view)); };
const credits = () => { const have = new Set(S.boot.credits.map(b => b.bill)); return S.boot.credits.concat(waiting().filter(o => o.view.owed > 0 && !have.has(o.view.bill)).map(o => o.view)).sort((a, b) => a.due < b.due ? -1 : 1); };
const customers = () => {
  const m = new Map(S.boot.customers.map(c => [c.id, { ...c }]));
  waiting().forEach(o => { let c = m.get(o.view.custId); if (!c && o.p.newCust) m.set(o.view.custId, c = { ...o.p.newCust, creditDays: 0, bills: 0, local: true }); if (c) { if (!c.last || c.last < o.view.date) c.last = o.view.date; } });
  return [...m.values()];
};
const stockOf = name => (S.boot.stock[name] || 0) - waiting().reduce((a, o) => a + o.view.lines.reduce((x, l) => x + (l.name === name ? l.pieces : 0), 0), 0);
const inCart = name => S.cart.reduce((a, l) => a + (l.name === name ? (l.qty + (l.free || 0)) * l.per : 0), 0);
const qtyText = (n, p) => { if (p.per <= 1) return money(n) + ' ' + p.piece; const s = n < 0 ? '-' : '', a = Math.abs(n), c = Math.floor(a / p.per), r = a % p.per; return s + (c ? money(c) + ' กล่อง' + (r ? ' ' + r + ' ' + p.piece : '') : r + ' ' + p.piece); };
const ago = k => { if (!k) return 'ยังไม่เคยซื้อ'; const d = diffDays(today(), k); return d <= 0 ? 'ซื้อล่าสุดวันนี้' : d === 1 ? 'ซื้อล่าสุดเมื่อวาน' : 'ซื้อล่าสุด ' + money(d) + ' วันก่อน'; };
const dueText = k => { const d = diffDays(k, today()); return d < 0 ? 'เกินกำหนด ' + -d + ' วัน' : d === 0 ? 'ครบกำหนดวันนี้' : 'อีก ' + d + ' วัน'; };
/** Still to be collected after the cheques the bank has not decided on yet. */
const toGet = b => r2(b.owed - (b.hold || 0));
const soon = () => credits().filter(b => toGet(b) > 0 && diffDays(b.due, today()) <= 3);
/** Earlier days with cash that were never sent in. */
const missedDays = () => { const sent = new Set(S.boot.days.map(d => d.date)), m = {}; bills().forEach(b => { if (b.status === OK && b.pay === CASH && b.date < today() && !sent.has(b.date)) m[b.date] = 1; }); S.boot.history.pays.forEach(p => { if (p.how === CASH && p.date < today() && !sent.has(p.date)) m[p.date] = 1; }); return Object.keys(m).sort(); };

/* ---------- receiving accounts: the server sends only those this person may use ---------- */
/** For one shop's region. A bill with a full tax invoice (tax) is only ever paid into a company account; every other bill and the cash deposit never. */
const accounts = (region, tax) => { const A = (S.boot.accounts || []).filter(a => !!a.co === !!tax), m = A.filter(a => a.all || (a.regions || []).includes(region)); return m.length || tax ? m : A; };
const depositAccounts = () => (S.boot.accounts || []).filter(a => !a.co);
const TAX_CASH = 'บิลที่ขอใบกำกับภาษีต้องโอนเข้าบัญชีบริษัท รับเป็นเงินสดไม่ได้';
const billAccounts = b => accounts((customers().find(x => x.id === b.custId) || {}).region, b.tax);
const account = id => (S.boot.accounts || []).find(a => a.id === id);
const accText = a => [a.bank, a.no, a.name].filter(Boolean).join(' ');
const noAcc = tax => tax ? 'บิลที่ขอใบกำกับภาษีต้องโอนเข้าบัญชีบริษัท แต่ยังไม่มีบัญชีบริษัทในระบบ กรุณาติดต่อออฟฟิศ' : 'ยังไม่มีบัญชีรับโอนของภาคนี้ กรุณาติดต่อออฟฟิศ';
const accPick = (L, label, tax) => !L.length ? `<div class="note r" style="margin:12px 0 0">${noAcc(tax)}</div>`
  : `<fieldset class="accs"><legend>${label}</legend>${L.map(a => `<label><input type="radio" name="acc" value="${esc(a.id)}" ${L.length === 1 ? 'checked' : ''}><span><b>${esc(a.id)}</b><br><span class="num">${esc(accText(a))}</span></span></label>`).join('')}</fieldset>${tax ? '<div class="note" style="margin:10px 0 0"><b>ดูสลิปก่อนบันทึก</b> ชื่อบัญชีผู้รับต้องเป็นชื่อบริษัท ถ้าลูกค้าโอนเข้าบัญชีภาคไปแล้ว กรุณาโทรหาออฟฟิศทันที</div>' : ''}`;
/** Paid in cash or into a regional account although the customer wants a full tax invoice (asked for after the sale). */
const paidWrong = b => b.status === OK && (b.pay === CASH || (b.pay === TRANSFER && !!account(b.account) && !account(b.account).co));
const wrongHow = b => b.pay === CASH ? 'บิลนี้รับเป็นเงินสด' : 'บิลนี้โอนเข้าบัญชี ' + esc(b.account);
const WRONG_DO = 'ใบกำกับภาษีต้องโอนเข้าบัญชีบริษัทเท่านั้น กรุณาโทรหาออฟฟิศ อย่าให้ลูกค้าโอนซ้ำก่อนออฟฟิศยืนยัน';
const picked = f => { const x = f.querySelector('[name=acc]:checked'); return x ? x.value : ''; };
/** Photo box inside a dialog; get() gives the picture. */
const SHOT_TIP = '<p class="mute small" style="margin-top:8px">ถ่ายสลิปทีละ 1 ใบต่อ 1 รูป วางให้เรียบ ถ่ายใกล้ ๆ ให้เห็นเวลาและเลขอ้างอิงชัด</p>';
const shotBox = '<label class="shot" style="margin-top:12px"><span>' + icon('cam').replace('<svg', '<svg width="34" height="34"') + '<br>ถ่ายหรือเลือกรูปสลิป</span><input type="file" accept="image/*"></label>' + SHOT_TIP;
const chequeShot = shotBox.replace(SHOT_TIP, '<p class="mute small" style="margin-top:8px">ถ่ายหน้าเช็คให้เห็นชื่อผู้รับเงิน วันที่ ยอดเงิน และเลขที่เช็คชัด</p>').replace('รูปสลิป', 'รูปเช็ค');
const BANKS = ['กรุงเทพ', 'กสิกรไทย', 'ไทยพาณิชย์', 'กรุงไทย', 'กรุงศรีอยุธยา', 'ทหารไทยธนชาต', 'ออมสิน', 'ธ.ก.ส.', 'อื่น ๆ'];
const chequeBox = `<div class="two"><label class="f">ธนาคารบนเช็ค<select name="cbank"><option value="">เลือกธนาคาร</option>${BANKS.map(b => `<option>${b}</option>`).join('')}</select></label><label class="f">เลขที่เช็ค<input name="cno" class="num" inputmode="numeric" maxlength="12" autocomplete="off"></label></div><label class="f">วันที่บนเช็ค<input name="cdate" type="date"></label><p class="mute small" style="margin-top:8px">ดูชื่อผู้รับเงินบนเช็คทุกครั้ง ห้ามรับเช็คที่สั่งจ่ายชื่อพนักงานหรือผู้ถือ บิลจะขึ้นว่าชำระแล้วเมื่อออฟฟิศเห็นว่าเช็คผ่าน</p>`;
const chequeRead = f => ({ bank: f.cbank.value, no: f.cno.value.replace(/\D/g, ''), date: f.cdate.value });
const chequeError = c => !c.bank ? 'กรุณาเลือกธนาคารบนเช็ค' : c.no.length < 6 ? 'กรุณาใส่เลขที่เช็คให้ครบ' : !c.date ? 'กรุณาใส่วันที่บนเช็ค' : diffDays(today(), c.date) > 180 ? 'เช็คเก่าเกิน 6 เดือน ธนาคารอาจไม่รับ กรุณาขอเช็คใบใหม่' : '';
const chequeText = c => `เช็ค${c.bank ? 'ธนาคาร' + c.bank : ''} เลขที่ ${c.no || '-'}${c.date ? ' ลงวันที่ ' + thDate(c.date) : ''}`;
const GUAR = 'ค้ำเครดิต', BACK = 'คืนลูกค้า';
const chequeNote = b => !b.cheque || b.status !== OK ? '' : b.cheque.status === GUAR || b.cheque.status === BACK ? `<div class="note ${b.cheque.status === BACK ? 'g' : ''}" style="margin:0 0 10px"><b>${b.cheque.status === BACK ? 'ชำระครบแล้ว กรุณาคืนเช็คค้ำให้ลูกค้า' : 'เช็คค้ำเครดิต ยังไม่นับว่าชำระแล้ว'}</b><br>${esc(chequeText(b.cheque))}</div>` : `<div class="note ${b.cheque.status === 'เช็คเด้ง' ? 'r' : b.cheque.status === 'ผ่านแล้ว' ? 'g' : ''}" style="margin:0 0 10px"><b>${b.cheque.status === 'เช็คเด้ง' ? 'เช็คเด้ง ยังไม่ได้รับเงิน กรุณาเก็บเงินจากลูกค้า' : b.cheque.status === 'ผ่านแล้ว' ? 'เช็คผ่านแล้ว' : 'รอเช็คเคลียร์ ยังไม่นับว่าชำระแล้ว'}</b><br>${esc(chequeText(b.cheque))}</div>`;
function shotReady(d) { let img = ''; d.addEventListener('change', async e => { if (e.target.type !== 'file' || !e.target.files[0]) return; const box = e.target.closest('.shot'); try { img = await shrink(e.target.files[0]); let i = $('img', box); if (!i) { i = new Image(); i.alt = 'สลิปที่เลือก'; $('span', box).replaceWith(i); } i.src = img; } catch (er) { toast(er.message); } }); return () => img; }

/* ---------- frame ---------- */
const tabs = () => me().admin ? [['check', 'ตรวจสอบ'], ...TABS] : TABS;
const TABS = [['sell', 'ขาย'], ['mine', 'ยอดขาย'], ['credit', 'เครดิต'], ['stock', 'สต๊อกรถ'], ['day', 'ส่งยอด']];
function render() {
  if (!me()) return;
  const keep = {}; document.querySelectorAll('[data-keep]').forEach(e => { keep[e.dataset.keep] = e.scrollTop; });
  const n = { credit: soon().length, day: missedDays().length, check: S.checks ? (S.checks.shops || []).length + S.checks.voids.length + S.checks.slips.length + (S.checks.taxes || []).length + (S.checks.cheques || []).filter(x => !(x.on > today())).length : 0 }, u = me();
  $('#app').innerHTML = `<div class="frame"><nav class="rail" aria-label="เมนูหลัก"><span class="logo"><img src="img/logo.png" alt="J&amp;N International"></span>
    ${tabs().map(([k, t]) => `<button data-act="tab" data-v="${k}" ${S.tab === k ? 'aria-current="page"' : ''}>${icon(k)}${t}${n[k] ? `<span class="badge num">${n[k]}</span>` : ''}</button>`).join('')}</nav>
    <header class="top${TEST ? ' test' : ''}"><div class="grow">${TEST ? `<b>โหมดทดสอบ</b> <span class="small">${TEST === 'seller' ? 'มุมมองพนักงานขาย' : 'มุมมองผู้ดูแล'} บิลในนี้ไม่ใช่ยอดจริง</span>` : `<b>${esc(u.name)}</b> <span class="mute small">${u.van ? 'รถ ' + esc(u.van) : esc(u.role)}</span>`}</div><span id="net"></span>${TEST ? `<button class="btn alt sm" data-act="test" data-v="${TEST === 'seller' ? 'admin' : 'seller'}">${TEST === 'seller' ? 'ดูแบบผู้ดูแล' : 'ดูแบบพนักงานขาย'}</button><button class="btn sm" data-act="test" data-v="">เลิกทดสอบ</button>` : S.boot.canTest && !DEMO ? '<button class="btn alt sm" data-act="test" data-v="seller">โหมดทดสอบ</button>' : ''}<button class="btn quiet sm" data-act="logout">ออกจากระบบ</button></header>
    <main class="main ${S.tab === 'sell' && !S.last ? 'sell' : ''} ${S.open ? 'open' : ''}" data-keep="${S.tab}">${VIEW[S.tab]()}</main></div>`;
  document.querySelectorAll('[data-keep]').forEach(e => { if (keep[e.dataset.keep]) e.scrollTop = keep[e.dataset.keep]; });
  paintNet();
  if (S.tab === 'sell' && S.last) paintReceipt(S.last, $('#rc'));
}
function paintNet() {
  const el = $('#net'); if (!el) return;
  const n = S.out.length;
  el.innerHTML = (S.bad.length ? `<button class="net wait" data-act="problems">ส่งไม่ผ่าน ${S.bad.length} รายการ</button> ` : '') + (n ? `<button class="net wait" data-act="sync">${S.syncing ? 'กำลังส่ง ' : 'รอส่ง '}${n} รายการ</button>` : S.online ? '<span class="net">บันทึกครบแล้ว</span>' : '<span class="net wait">ไม่มีอินเทอร์เน็ต ขายต่อได้</span>');
}

/* ---------- clock in, clock out, place ---------- */
const C_IN = 'เข้างาน', C_OUT = 'ออกงาน';
let fix = null;      // last place found on this tablet
/** Where the tablet is now: { lat, lng, acc } or { err }. Asked only at clock in, clock out and while a bill is made. */
const locate = () => new Promise(done => {
  const ok = g => { fix = { g, at: Date.now() }; done(g); };
  if (DEMO) return ok(DEMO.geo || { err: 'ตัวทดลอง' });
  if (!navigator.geolocation) return done({ err: 'แท็บเล็ตไม่รองรับ' });
  navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
    e => { if (e.code === 1) fix = null; done({ err: e.code === 1 ? 'ไม่ได้อนุญาตตำแหน่ง' : 'หาตำแหน่งไม่ได้' }); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});
let fixErr = ''; const findPlace = () => { if (me().van) locate().then(g => { fixErr = g.err || ''; }); };
const placeNow = () => fix && Date.now() - fix.at < 5 * 6e4 ? fix.g : { err: fixErr || 'ยังหาตำแหน่งไม่เสร็จ' };
/** Today's state: what the server knows plus taps that are still queued. */
function clockNow() {
  const c = S.boot.clock && S.boot.clock.date === today() ? { ...S.boot.clock } : { on: false, in: '', out: '' };
  S.out.forEach(o => { if (o.type !== 'clock') return; const t = bkk(o.p.at); if (t.slice(0, 10) !== today()) return; if (o.p.kind === C_IN) { c.on = true; c.in = c.in || t.slice(11, 16); c.out = ''; } else { c.on = false; c.out = t.slice(11, 16); } });
  return c;
}
function clockCard() {
  const c = clockNow(), b = (k, t, cls) => `<button class="btn ${cls} sm" data-act="clock" data-v="${k}" ${S.clocking ? 'disabled' : ''}>${S.clocking ? 'กำลังหาตำแหน่ง' : t}</button>`;
  return `<section class="trip"><div class="row wrap"><span class="grow"><b>${c.on ? `เข้างานแล้ว ${c.in} น.` : c.out ? `ออกงานแล้ว ${c.out} น.` : 'ยังไม่ได้ลงเวลาเข้างาน'}</b><br><span class="mute small">แอปบันทึกเวลาและตำแหน่งเฉพาะตอนเข้างาน ออกงาน และเปิดบิล</span></span>${c.on ? b(C_OUT, 'ออกงาน', 'alt') : b(C_IN, c.out ? 'เข้างานอีกครั้ง' : 'เข้างาน', c.out ? 'alt' : '')}</div></section>`;
}
async function clockTap(kind) {
  if (S.clocking) return;
  const who = me().email, at = Date.now(); S.clocking = true; render();
  const geo = await locate(); S.clocking = false;
  if (!me() || me().email !== who) return;
  S.out.push({ type: 'clock', p: { id: uid('K'), kind, at, geo } }); saveOut(); render(); flush();
  toast(geo.err ? 'บันทึกเวลาแล้ว แต่ไม่มีตำแหน่ง กรุณาเปิดตำแหน่งในแท็บเล็ต' : kind + 'แล้ว ' + bkk(at).slice(11, 16) + ' น.');
}

/* ---------- sell ---------- */
const VIEW = {};
VIEW.sell = () => {
  if (S.last) return doneView();
  if (!me().van) return '<div class="pane"><div class="note">บัญชีนี้ยังไม่ได้ผูกกับรถ จึงขายไม่ได้ ให้ผู้ดูแลใส่ชื่อรถในแท็บ ผู้ใช้ ของ Google Sheet</div></div>';
  return `<section class="pane" data-keep="pane${S.cust ? 1 : 0}">${S.cust ? goodsView() : pickView()}</section><aside class="billside">${billView()}</aside>`;
};
function pickView() {
  const due = soon().length;
  return clockCard() + `${due ? `<button class="note r" style="width:100%;text-align:left" data-act="tab" data-v="credit"><b>มีบิลเครดิต ${due} บิลที่ใกล้หรือเกินกำหนดชำระ</b><br>แตะเพื่อดูรายชื่อและเตือนลูกค้า</button>` : ''}
    <div class="row wrap" style="margin-bottom:14px"><h1 class="grow">ขายให้ลูกค้ารายไหน</h1><button class="btn alt" data-act="newcust">${icon('plus')}ลูกค้าใหม่</button></div>
    <div class="search">${icon('find')}<input class="in" id="find" type="search" placeholder="พิมพ์ชื่อร้านหรือเบอร์โทร" aria-label="ค้นหาลูกค้า" autocomplete="off" value="${esc(S.find)}"></div>
    <div class="seg kinds" role="group" aria-label="ประเภทลูกค้า">${[['', 'ทั้งหมด', customers().length], ['new', 'ลูกค้าใหม่', customers().filter(c => c.isNew || c.local).length], ['old', 'ลูกค้าเก่า', customers().filter(c => !c.isNew && !c.local).length]].map(([k, t, n]) => `<button data-act="kind" data-v="${k}" aria-pressed="${S.kind === k}">${t} <span class="num">${money(n)}</span></button>`).join('')}</div>
    <ul class="list" id="custs">${custList()}</ul>`;
}
/** A shop typed in by a seller can buy at once, but waits for head office before it earns new-customer commission or credit. */
const waitChip = c => c.wait || (c.local && !me().admin) ? ' <span class="chip y">รออนุมัติ</span>' : '';
function custList() {
  const q = S.find.trim().toLowerCase(), qd = q.replace(/\D/g, '');
  let L = customers().filter(c => !S.kind || (S.kind === 'new') === !!(c.isNew || c.local));
  if (q) L = L.filter(c => (c.name + ' ' + (c.contact || '') + ' ' + (c.province || '')).toLowerCase().includes(q) || (qd.length > 2 && String(c.phone).replace(/\D/g, '').includes(qd)));
  L.sort((a, b) => a.name.localeCompare(b.name, 'th'));
  if (!L.length) return `<li class="empty">${q ? 'ไม่พบลูกค้าที่ค้นหา' : !me().admin && !(S.boot.regions || []).length ? 'บัญชีนี้ยังไม่ได้กำหนดภาค กรุณาแจ้งผู้ดูแล' : 'ยังไม่มีรายชื่อลูกค้าในภาคของคุณ'}<br><br><button class="btn" data-act="newcust">${icon('plus')}เพิ่มลูกค้าใหม่</button></li>`;
  return L.slice(0, 80).map(c => { const d = c.last ? diffDays(today(), c.last) : null;
    return `<li><button data-act="cust" data-v="${esc(c.id)}"><span class="grow"><b>${esc(c.name)}</b> ${c.isNew || c.local ? '<span class="chip g">ลูกค้าใหม่</span>' : ''}${waitChip(c)}<br><span class="mute small">${esc([c.province, c.phone].filter(Boolean).join(', '))}</span></span>${c.creditDays ? `<span class="chip">เครดิต ${c.creditDays} วัน</span>` : ''}<span class="chip ${d === null ? '' : d > 30 ? 'y' : 'g'}">${ago(c.last)}</span></button></li>`; }).join('')
    + (L.length > 80 ? `<li class="empty">แสดง 80 จาก ${L.length} ราย พิมพ์ชื่อเพื่อค้นหา</li>` : '');
}
// products that have a picture in img/p; the others show their name on the tile
const PICS = { S01: 'img/p/S01.webp', S08: 'img/p/S08.webp', S11: 'img/p/S11.webp', S12: 'img/p/S12.webp', S14: 'img/p/S14.webp', S19: 'img/p/S19.webp' };
const pic = p => PICS[p.code] ? `<img src="${PICS[p.code]}" alt="" width="480" height="480">` : `<span class="nopic" aria-hidden="true">${esc(p.name.split(' ตรา ')[0])}</span>`;
/** How a product can be sold: by the box when the box size or a box price is known, by the piece when it has a piece price or no box size. */
const units = p => { const box = p.per > 1 || p.casePrice > 0; return [box && { u: 'case', t: 'กล่อง', price: p.casePrice, min: p.minCase || 0, per: p.per }, (p.piecePrice > 0 || !box) && { u: 'piece', t: p.piece, price: p.piecePrice, min: 0, per: 1 }].filter(Boolean); };
function goodsView() {
  const P = S.boot.products, n = S.cart.length;
  return `<div class="row wrap"><h1 class="grow">แตะรูปสินค้าที่ขาย</h1><span class="chip ${S.cust.last ? 'g' : ''}">${ago(S.cust.last)}</span></div>
    <div class="goods">${P.map(p => { const left = stockOf(p.name) - inCart(p.name), L = S.cart.filter(l => l.code === p.code);
      return `<button class="good ${L.length ? 'on' : ''}" data-act="add" data-v="${esc(p.code)}"><span class="pic">${pic(p)}${L.length ? `<span class="inbill num">${L.map(l => money(l.qty) + ' ' + esc(l.unitName)).join(' + ')}</span>` : ''}</span><b>${esc(p.name)}</b><span class="small ${left < 0 ? 'over' : 'mute'}">${left < 0 ? 'เกินสต๊อก ' + qtyText(-left, p) : 'เหลือบนรถ ' + qtyText(left, p)}</span></button>`; }).join('')
      || '<p class="empty">ยังไม่มีสินค้าที่เปิดขาย ให้ผู้ดูแลเปิดในแท็บ สินค้า</p>'}</div>
    ${n ? `<button class="btn big billbar" data-act="openbill"><span>ดูบิล ${n} รายการ</span><span class="num">${money(total())} บาท</span></button>` : ''}`;
}
const total = () => r2(S.cart.reduce((a, l) => a + l.qty * l.price, 0));
function billView() {
  const c = S.cust;
  return `<button class="btn quiet sm onlynarrow" data-act="closebill" style="background:#fff">กลับไปเลือกสินค้า</button><div class="slip"><div class="who">${c ? `<div class="row"><div class="grow"><b style="font-weight:650;font-size:19px">${esc(c.name)}</b><br><span class="mute small">${esc(c.phone)}</span> <span class="chip ${c.isNew || c.local ? 'g' : ''}">${c.isNew || c.local ? 'ลูกค้าใหม่' : 'ลูกค้าเก่า'}</span>${waitChip(c)}</div><button class="btn quiet sm" data-act="nocust">เปลี่ยน</button></div>` : '<b>บิลใหม่</b><br><span class="mute">เลือกลูกค้าก่อนเริ่มขาย</span>'}</div>
    <ul class="lines" data-keep="lines">${S.cart.map((l, i) => `<li><div class="row"><span class="grow" style="font-weight:550">${esc(l.name)}</span><b class="num">${money(l.qty * l.price)}</b></div><div class="step"><button data-act="dec" data-v="${i}" aria-label="ลด ${esc(l.name)}">−</button><input class="num" inputmode="numeric" data-qty="${i}" value="${l.qty}" aria-label="จำนวน ${esc(l.name)}"><button data-act="inc" data-v="${i}" aria-label="เพิ่ม ${esc(l.name)}">+</button><button class="deal num" data-act="deal" data-v="${i}"><span>${esc(l.unitName)}ละ ${money(l.price)}</span>${l.free ? `<span class="chip g">แถม ${money(l.free)}</span>` : '<small>แก้ราคา/แถม</small>'}</button></div></li>`).join('')}</ul>
    <div class="sum"><span>รวม</span><span class="num">${money(total())}</span></div></div>
    <button class="btn big full" data-act="checkout" ${S.cart.length && c ? '' : 'disabled'}>รับชำระเงิน</button>`;
}

function dialog(html, onReady) {
  const old = $('dialog'); if (old) old.remove();
  const d = document.createElement('dialog'); d.innerHTML = html; document.body.append(d);
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', e => { if (e.target.closest('[data-x]')) d.close(); });
  d.showModal(); if (onReady) onReady(d); return d;
}
const head = t => `<div class="dh"><h1>${t}</h1><button type="button" class="x" data-x aria-label="ปิด">×</button></div>`;
/** Run a server action from a form: lock the button, show the error next to it. */
async function run(form, fn) {
  const b = $('[type=submit]', form), er = $('.err', form), t = b.textContent; er.textContent = '';
  b.disabled = true; b.textContent = 'กำลังบันทึก';
  try { await fn(); } catch (e) { er.textContent = e.message; } finally { b.disabled = false; b.textContent = t; }
}

function newCustDialog() {
  dialog(`<form>${head('ลูกค้าใหม่')}<label class="f" style="margin:0">ชื่อร้านหรือชื่อลูกค้า<input name="name" required maxlength="120" value="${esc(/\d{4}/.test(S.find) ? '' : S.find)}"></label>
    <div class="two"><label class="f">เบอร์โทร<input name="phone" type="tel" required maxlength="40" value="${esc(/^[\d\s-]{4,}$/.test(S.find) ? S.find : '')}"></label><label class="f">ชื่อผู้ติดต่อ (ไม่บังคับ)<input name="contact" maxlength="80"></label>
    <label class="f">จังหวัด<input name="province" maxlength="60" list="provs"><datalist id="provs">${[...new Set(customers().map(c => c.province).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th')).map(v => `<option value="${esc(v)}">`).join('')}</datalist></label><label class="f">ภาค<select name="region">${me().admin ? '<option value="">เลือกภาค</option>' : ''}${(S.boot.regions || []).map(r => `<option>${esc(r)}</option>`).join('')}</select></label><label class="f">อีเมล (ไม่บังคับ)<input name="email" type="email" maxlength="120"></label></div>
    <label class="f">ที่อยู่<textarea name="address" rows="2" maxlength="300"></textarea></label>${me().admin ? '' : '<p class="mute small" style="margin-top:10px">ขายให้ร้านใหม่ได้เลย ส่วนค่าคอมลูกค้าใหม่และเครดิต จะได้หลังออฟฟิศอนุมัติร้านนี้</p>'}<p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:18px">ใช้ลูกค้ารายนี้</button></form>`, d => {
    // the same province was used before: suggest its region
    $('[name=province]', d).onchange = e => { const k = customers().find(c => c.region && c.province === e.target.value.trim()), r = $('[name=region]', d); if (k && !r.value) r.value = k.region; };
    $('form', d).onsubmit = e => {
      e.preventDefault(); const c = Object.fromEntries(new FormData(e.target)); Object.keys(c).forEach(k => { c[k] = c[k].trim(); });
      const key = v => String(v || '').replace(/\D/g, '').replace(/^66/, '0'), ph = key(c.phone);
      if (!c.name) return void ($('.err', d).textContent = 'กรุณาใส่ชื่อร้านหรือชื่อลูกค้า');
      if (ph.length < 9) return void ($('.err', d).textContent = 'เบอร์โทรต้องมีอย่างน้อย 9 หลัก');
      const use = (x, dup) => { S.cust = x; if (dup) toast('เบอร์นี้มีอยู่แล้ว ใช้ข้อมูลร้าน ' + x.name); S.find = ''; d.close(); render(); };
      const dup = customers().find(x => key(x.phone) === ph); if (dup) return void use(dup, true);
      const fresh = { ...c, id: uid('C'), creditDays: 0, bills: 0, local: true };
      // the server knows the numbers of every region. Without a signal the sale goes on and the office sees the shop marked
      run(e.target, async () => {
        let r; try { r = await api('checkPhone', ph); } catch (x) { if (x.code === 'BAD') throw x; r = {}; }
        if (!d.isConnected || !me()) return;
        if (r.customer) { mergeCust(r.customer); saveBoot(); use(r.customer, true); } else use(fresh);
      });
    };
  });
}

/** Quantity, price and free goods of one product. Opens from a picture, or from a line on the bill to change it. */
function itemDialog(code, unit) {
  const p = S.boot.products.find(x => x.code === code), U = units(p), has = u => S.cart.find(l => l.code === code && l.unit === u);
  let u = U.find(x => x.u === unit) || U.find(x => has(x.u)) || U[0];
  dialog(`<form class="item">${head(esc(p.name))}<div class="itemtop"><span class="pic">${pic(p)}</span><div class="grow">
    ${U.length > 1 ? `<div class="seg" role="group" aria-label="หน่วยขาย">${U.map(x => `<button type="button" data-u="${x.u}">${esc(x.t)}</button>`).join('')}</div>` : ''}
    <label class="f" style="margin-top:0">จำนวน (<span class="un"></span>)<span class="qty"><button type="button" data-q="-1" aria-label="ลด">−</button><input name="qty" class="in money num" inputmode="numeric" required><button type="button" data-q="1" aria-label="เพิ่ม">+</button></span></label><p class="mute small" id="per"></p></div></div>
    <div class="two"><label class="f">ราคาต่อ<span class="un"></span> (บาท)<input name="price" class="in money num" inputmode="decimal" required></label><label class="f">แถม (<span class="un"></span>)<input name="free" class="in money num" inputmode="numeric" placeholder="0"></label></div>
    <p class="mute small" id="list"></p><div class="sum"><span>รวม</span><span class="num" id="lt"></span></div><p class="err" role="alert"></p><button class="btn big full" type="submit" id="put"></button></form>`, d => {
    const f = $('form', d), num = x => parseFloat(x.value.replace(/,/g, '')), er = $('.err', d);
    const sum = () => { const q = num(f.qty) || 0; $('#lt', d).textContent = money(r2(q * (num(f.price) || 0))) + ' บาท'; $('#per', d).textContent = u.per > 1 ? `1 กล่อง = ${u.per} ${p.piece}${q > 0 ? ' รวม ' + money(q * u.per) + ' ' + p.piece : ''}` : ''; };
    const show = () => { const l = has(u.u); d.querySelectorAll('.un').forEach(x => { x.textContent = u.t; }); d.querySelectorAll('[data-u]').forEach(b => b.setAttribute('aria-pressed', b.dataset.u === u.u));
      f.qty.value = l ? l.qty : 1; f.price.value = l ? l.price : u.price || ''; f.free.value = l && l.free ? l.free : ''; er.textContent = ''; $('#put', d).textContent = l ? 'แก้ไขในบิล' : 'ใส่ในบิล';
      $('#list', d).textContent = [u.price ? 'ราคาปกติ ' + money(u.price) + ' บาท' : '', u.min ? 'ราคาต่ำสุด ' + money(u.min) + ' บาท' : ''].filter(Boolean).join(' '); sum(); };
    show(); f.qty.select(); f.oninput = sum; f.qty.onfocus = f.price.onfocus = e => e.target.select();
    d.addEventListener('click', e => { const q = e.target.closest('[data-q]'), b = e.target.closest('[data-u]'); if (q) { f.qty.value = Math.max(1, (num(f.qty) || 0) + +q.dataset.q); sum(); } if (b) { u = U.find(x => x.u === b.dataset.u); show(); } });
    f.onsubmit = e => {
      e.preventDefault(); const q = Number(f.qty.value.replace(/,/g, '')), pr = r2(num(f.price)), fr = f.free.value.trim() === '' ? 0 : Number(f.free.value);
      if (!Number.isInteger(q) || q < 1 || q > 100000) return void (er.textContent = 'กรุณาใส่จำนวนเป็นเลขเต็ม');
      if (!(pr > 0)) return void (er.textContent = 'กรุณาใส่ราคา');
      if (u.min && pr < u.min) return void (er.textContent = 'ต่ำกว่าราคาต่ำสุด ' + money(u.min) + ' บาท กรุณาขออนุมัติจากออฟฟิศ');
      if (!Number.isInteger(fr) || fr < 0 || fr > q) return void (er.textContent = 'จำนวนแถมต้องไม่เกินจำนวนที่ซื้อ');
      let l = has(u.u); if (!l) S.cart.push(l = { code, name: p.name, unit: u.u, unitName: u.t, per: u.per });
      l.qty = q; l.price = pr; l.free = fr; d.close(); render();
    };
  });
}

/** Buyer details for a full tax invoice, filled in from the last time this customer asked. */
const taxFields = t => { t = t || {}; const hq = !t.branch || t.branch === 'สำนักงานใหญ่'; return `<label class="f">ชื่อผู้ซื้อ (บริษัทหรือบุคคล)<input name="tname" maxlength="160" value="${esc(t.name)}"></label><div class="two"><label class="f">เลขผู้เสียภาษี 13 หลัก<input name="tid" class="num" inputmode="numeric" maxlength="17" value="${esc(t.id)}"></label><label class="f">สำนักงานใหญ่หรือสาขา<input name="tbranch" maxlength="60" placeholder="เช่น สาขา 00001" value="${esc(hq ? 'สำนักงานใหญ่' : t.branch)}"></label></div><label class="f">ที่อยู่ในใบกำกับภาษี<textarea name="taddr" rows="2" maxlength="300">${esc(t.address)}</textarea></label>`; };
const taxRead = f => ({ name: f.tname.value.trim(), id: f.tid.value.replace(/\D/g, ''), branch: f.tbranch.value.trim() || 'สำนักงานใหญ่', address: f.taddr.value.trim() });
const taxError = t => !t.name ? 'กรุณาใส่ชื่อผู้ซื้อในใบกำกับภาษี' : t.id.length !== 13 ? 'เลขผู้เสียภาษีต้องมี 13 หลัก' : !t.address ? 'กรุณาใส่ที่อยู่ในใบกำกับภาษี' : '';
function taxDialog(b) {
  const c = customers().find(x => x.id === b.custId) || {};
  dialog(`<form>${head('บริษัทออกใบกำกับภาษี')}<p>${esc(b.cust)} ยอด <b class="num">${money(b.net)}</b> บาท ออฟฟิศจะออกใบกำกับภาษีเต็มรูปแบบให้ตามข้อมูลนี้</p>${paidWrong(b) ? `<div class="note r" style="margin:10px 0 0"><b>${wrongHow(b)}</b><br>${WRONG_DO}</div>` : ''}${taxFields(b.tax || c.tax)}<p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">ส่งให้ออฟฟิศ</button></form>`, d => {
    const f = $('form', d); f.onsubmit = e => { e.preventDefault(); const t = taxRead(f), er = taxError(t); if (er) return void ($('.err', f).textContent = er); run(f, async () => { await flushFirst(); const r = await api('addTax', b.bill, t); mergeBill(r.bill); if (r.customer) mergeCust(r.customer); if (S.last && S.last.bill === b.bill) S.last = r.bill; saveBoot(); d.close(); toast('ส่งข้อมูลให้ออฟฟิศแล้ว'); render(); }); };
  });
}
const taxNote = b => !b.tax || b.status !== OK ? '' : `<div class="note g" style="margin:0 0 10px">${b.tax.status === 'ออกแล้ว' ? 'ออกใบกำกับภาษีแล้ว เลขที่ ' + esc(b.tax.no) : 'รอออฟฟิศออกใบกำกับภาษีเต็มรูปแบบ'}<br>${esc(b.tax.name)}</div>${paidWrong(b) && b.tax.status !== 'ออกแล้ว' ? `<div class="note r" style="margin:0 0 10px"><b>${wrongHow(b)}</b><br>${WRONG_DO}</div>` : ''}`;

function checkoutDialog() {
  findPlace();
  const sub = total(), c = S.cust; let days = c.creditDays || 0; let pay = CASH, later = false;
  dialog(`<form>${head('รับชำระเงิน')}<div class="seg" role="group" aria-label="วิธีชำระ">${[CASH, TRANSFER, CREDIT, CHEQUE].map(p => `<button type="button" data-p="${p}" aria-pressed="${p === CASH}">${p}</button>`).join('')}</div>
    <div class="seg" role="group" aria-label="การส่งของ" style="margin-top:14px"><button type="button" data-l="" aria-pressed="true">รับของจากรถตอนนี้</button><button type="button" data-l="1" aria-pressed="false">ส่งจากโรงงานวันหลัง</button></div>
    <div id="ldate" hidden><label class="f">วันที่ลูกค้ารับของ<input name="deliver" type="date" min="${today()}" max="${addDays(today(), 180)}"></label><p class="mute small" style="margin-top:4px">บิลนี้จะไม่ตัดสต๊อกบนรถ</p></div>
    <label class="tick"><input type="checkbox" name="tax"><span><b>บริษัทออกใบกำกับภาษี</b><br><span class="mute small">ลูกค้าขอใบกำกับภาษีเต็มรูปแบบ</span></span></label><div id="taxbox" hidden>${taxFields(c.tax)}</div>
    ${c.askPhone ? '<label class="f">เบอร์โทรของร้านนี้ (ขอจากลูกค้าใหม่)<input name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="off"></label><p class="mute small" style="margin-top:4px">เบอร์ที่มีอยู่ซ้ำกับร้านอื่น กรุณาถามลูกค้าแล้วพิมพ์ใหม่</p>' : ''}
    <div class="two"><label class="f">ส่วนลด (บาท)<input name="disc" class="num" inputmode="decimal" placeholder="0"></label><label class="f">หมายเหตุ (ไม่บังคับ)<input name="note" maxlength="200"></label></div>
    <div class="sum" style="margin-top:14px"><span>ยอดสุทธิ</span><span class="num" id="net2"></span></div><div id="how"></div><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:14px">บันทึกการขาย</button></form>`, d => {
    const f = $('form', d), disc = () => r2(parseFloat(f.disc.value.replace(/,/g, '')) || 0), net = () => r2(sub - disc());
    const change = () => { const g = parseFloat(f.got.value.replace(/,/g, '')); $('#chg', d).textContent = !g ? '' : g >= net() ? 'เงินทอน ' + money(g - net()) + ' บาท' : 'ยังขาด ' + money(net() - g) + ' บาท'; };
    const over = () => pay === CHEQUE && f.cdate.value ? diffDays(f.cdate.value, today()) : 0;
    const max = S.boot.maxCredit || 30, free = () => S.boot.oldCheque && c.known && !(c.isNew || c.local || c.wait), tooFar = () => over() > (free() ? max : days);
    const ahead = () => { const n = over(); $('#ahead', d).innerHTML = n > max ? `<div class="note r" style="margin:10px 0 0">เช็คลงวันที่ล่วงหน้า ${n} วัน บริษัทให้ไม่เกิน ${max} วัน กรุณาขอเช็คใบใหม่</div>` : tooFar() ? `<div class="note r" style="margin:10px 0 0">เช็คลงวันที่ล่วงหน้า ${n} วัน นับเป็นเครดิต ร้านนี้${days ? 'ได้รับอนุมัติไม่เกิน ' + days + ' วัน' : 'ยังไม่ได้รับอนุมัติเครดิต'} กรุณาติดต่อออฟฟิศก่อนเปิดบิล<button type="button" class="btn sm" data-again style="display:block;margin-top:8px">ออฟฟิศอนุมัติแล้ว ตรวจอีกครั้ง</button></div>` : ''; };
    const how = () => {
      $('#net2', d).textContent = money(net());
      if (pay === CASH) { const n = net(), opts = [...new Set([n, Math.ceil(n / 100) * 100, Math.ceil(n / 500) * 500, Math.ceil(n / 1000) * 1000])].slice(0, 4);
        $('#how', d).innerHTML = `<label class="f">รับเงินมา (บาท)<input name="got" class="in money num" inputmode="decimal"></label><div class="quick">${opts.map(o => `<button type="button" class="num" data-got="${o}">${o === n ? 'พอดี' : money(o)}</button>`).join('')}</div><p id="chg" style="margin-top:8px;font-weight:650;font-size:20px;min-height:1.5em"></p>`;
      } else if (pay === CHEQUE) { $('#how', d).innerHTML = chequeBox + '<div id="ahead"></div>'; f.cdate.onchange = ahead; }
      else $('#how', d).innerHTML = pay === CREDIT ? (days ? `<div class="note" style="margin:8px 0 0">เครดิต <b>${days} วัน</b> ตามที่ออฟฟิศอนุมัติ<br>ครบกำหนดชำระ <b>${thDate(addDays(today(), days))}</b><br>ต้องมีเช็คค้ำทุกบิล ลงวันที่ไม่เกินวันครบกำหนด</div>${chequeBox}` : '<div class="note" style="margin:8px 0 0">ร้านนี้ยังไม่ได้รับอนุมัติเครดิต กรุณาติดต่อออฟฟิศก่อนเปิดบิล<button type="button" class="btn sm" data-again style="margin-top:8px">ออฟฟิศอนุมัติแล้ว ตรวจอีกครั้ง</button></div>') : accPick(accounts(c.region, f.tax.checked), f.tax.checked ? 'ขอใบกำกับภาษี ต้องโอนเข้าบัญชีบริษัท' : 'ลูกค้าโอนเข้าบัญชีไหน', f.tax.checked) + '<p class="mute small" style="margin-top:8px">หลังบันทึก ให้แนบรูปสลิปโอนของบิลนี้</p>';
      if (pay === CREDIT && days) f.cdate.value = addDays(today(), days);
    };
    how();
    d.addEventListener('click', e => {
      const p = e.target.closest('[data-p]'), g = e.target.closest('[data-got]'), l = e.target.closest('[data-l]');
      const again = e.target.closest('[data-again]');
      if (again) { again.disabled = true; api('boot').then(b => { useBoot(b); const n = b.customers.find(x => x.id === c.id); if (n) { S.cust = n; days = n.creditDays || 0; } if (!days) toast('ยังไม่พบการอนุมัติของร้านนี้'); if (d.isConnected && pay === CREDIT) how(); if (d.isConnected && pay === CHEQUE) ahead(); }).catch(er => { again.disabled = false; toast(er.message); }); }
      if (l) { later = !!l.dataset.l; d.querySelectorAll('[data-l]').forEach(x => x.setAttribute('aria-pressed', x === l)); $('#ldate', d).hidden = !later; }
      if (p && !p.disabled) { pay = p.dataset.p; d.querySelectorAll('[data-p]').forEach(x => x.setAttribute('aria-pressed', x === p)); how(); }
      if (g) { f.got.value = g.dataset.got; change(); }
    });
    f.tax.onchange = () => { $('#taxbox', d).hidden = !f.tax.checked; if (pay === TRANSFER) how(); if (f.tax.checked && !f.tname.value) f.tname.focus(); };
    f.oninput = e => { if (e.target.name === 'disc' && (pay === CHEQUE || pay === CREDIT)) $('#net2', d).textContent = money(net()); else if (e.target.name === 'disc') { const a = picked(f); how(); if (a && pay === TRANSFER) f.querySelectorAll('[name=acc]').forEach(x => { x.checked = x.value === a; }); } if (e.target.name === 'got') change(); };
    f.onsubmit = e => {
      e.preventDefault(); const er = $('.err', d), D = disc();
      if (D < 0 || D > sub) return void (er.textContent = 'ส่วนลดต้องไม่เกินยอดขาย');
      if (pay === CASH && f.got.value && parseFloat(f.got.value.replace(/,/g, '')) < net()) return void (er.textContent = 'เงินที่รับมาน้อยกว่ายอดสุทธิ');
      if (pay === CREDIT && !days) return void (er.textContent = 'ร้านนี้ยังไม่ได้รับอนุมัติเครดิต กรุณาติดต่อออฟฟิศก่อน');
      const chq = pay === CHEQUE || pay === CREDIT ? chequeRead(f) : null, cerr = chq && (chequeError(chq) || (pay === CREDIT ? (chq.date > addDays(today(), days) ? 'วันที่บนเช็คต้องไม่เกินวันครบกำหนดชำระ' : '') : over() > max ? 'เช็คลงวันที่ล่วงหน้าเกิน ' + max + ' วัน กรุณาขอเช็คใบใหม่' : tooFar() ? 'เช็คลงวันที่ล่วงหน้าเกินเครดิตที่ออฟฟิศอนุมัติ กรุณาติดต่อออฟฟิศก่อน' : '')); if (cerr) return void (er.textContent = cerr);
      if (pay === CASH && f.tax.checked) return void (er.textContent = TAX_CASH);
      if (pay === TRANSFER && !picked(f)) return void (er.textContent = accounts(c.region, f.tax.checked).length ? 'กรุณาเลือกบัญชีที่ลูกค้าโอนเข้า' : noAcc(f.tax.checked));
      const tel = c.askPhone ? f.phone.value.replace(/\D/g, '').replace(/^66/, '0') : ''; if (c.askPhone && !/^0\d{8,9}$/.test(tel)) { er.textContent = 'กรุณาใส่เบอร์โทรของร้านให้ครบ'; return void f.phone.focus(); }
      if (later && !(f.deliver.value >= today())) return void (er.textContent = 'กรุณาเลือกวันที่ลูกค้ารับของ');
      const tax = f.tax.checked ? taxRead(f) : null, terr = tax && taxError(tax); if (terr) return void (er.textContent = terr);
      if (saveSale(pay, D, f.note.value.trim(), days, later ? f.deliver.value : '', pay === TRANSFER ? picked(f) : '', tax, tel, chq)) { d.close(); render(); } else er.textContent = 'พื้นที่ในแท็บเล็ตเต็ม กรุณาต่ออินเทอร์เน็ตแล้วลองอีกครั้ง';
    };
  });
}

function saveSale(pay, discount, note, days, deliver, acc, tax, tel, chq) {
  const at = Date.now(), iso = bkk(at), c = S.cust, sub = total(), net = r2(sub - discount), date = iso.slice(0, 10);
  const bill = 'CV' + iso.slice(2, 10).replace(/-/g, '') + '-' + iso.slice(11, 19).replace(/:/g, '') + '-' + rnd(2);
  const p = { bill, at, pay, discount, note, lines: S.cart.map(l => ({ code: l.code, unit: l.unit, qty: l.qty, price: l.price, free: l.free || 0 })) };
  p.geo = placeNow();
  if (deliver) p.deliver = deliver;
  if (acc) p.account = acc;
  if (tax) p.tax = tax;
  if (chq) p.cheque = chq;
  if (tel) p.phone = tel;
  if (c.local) p.newCust = { id: c.id, name: c.name, contact: c.contact, phone: c.phone, email: c.email, address: c.address, province: c.province, region: c.region }; else p.custId = c.id;
  const view = { bill, date, time: iso.slice(11, 16), seller: me().name, van: me().van, custId: c.id, cust: c.name, isNew: !!(c.local || c.isNew), pay, sub, disc: discount, net, due: pay === CREDIT ? addDays(date, days) : chq ? (chq.date > date ? chq.date : date) : '', paid: pay === CREDIT || chq ? 0 : net, owed: pay === CREDIT || chq ? net : 0, hold: pay === CHEQUE ? net : 0, cheque: chq ? { ...chq, amount: net, status: pay === CREDIT ? GUAR : 'รอเคลียร์' } : null, status: OK, note, deliver: deliver || date, toSend: !!deliver, waiting: true, tax: tax ? { ...tax, status: 'รอออก', no: '' } : null, account: acc || '', slip: pay === TRANSFER ? 'ยังไม่มีสลิป' : chq ? 'ยังไม่มีรูปเช็ค' : '', cancel: '',
    lines: S.cart.map(l => ({ name: l.name, unit: l.unitName, qty: l.qty, price: l.price, total: r2(l.qty * l.price), free: l.free || 0, pieces: deliver ? 0 : (l.qty + (l.free || 0)) * l.per })) };
  S.out.push({ type: 'sale', p, view });
  if (!saveOut() && !DEMO) { S.out.pop(); saveOut(); return false; }
  S.last = view; S.lastMail = c.email || ''; S.cart = []; S.cust = null; S.open = false; S.find = '';
  flush(); return true;
}

/* ---------- receipt ---------- */
const receiptTitle = b => b.pay === CREDIT ? 'ใบส่งของ (เครดิต)' : b.pay === CHEQUE && b.owed > 0 ? 'ใบส่งของ (เช็ครอเคลียร์)' : 'ใบเสร็จรับเงิน';
const shareBtns = b => `<button class="btn line full" data-act="share" data-v="${b.bill}">${icon('chat')}ส่งทาง LINE</button>${S.boot.email ? `<button class="btn alt full" data-act="mail" data-v="${b.bill}">${icon('mail')}ส่งทางอีเมล</button>` : ''}<button class="btn quiet full" data-act="save" data-v="${b.bill}">บันทึกรูปใบเสร็จ</button>`;
const needSlip = b => b.status === OK && (b.slip === 'ยังไม่มีสลิป' || b.slip === 'ยังไม่มีรูปเช็ค' || b.slip === 'ไม่พบเงิน');
const slipBtn = b => needSlip(b) ? `<div class="note ${b.slip === 'ไม่พบเงิน' ? 'r' : ''}" style="margin:0">${b.slip === 'ไม่พบเงิน' ? 'ออฟฟิศไม่พบเงินโอนของบิลนี้' : b.pay === CREDIT ? 'บิลเครดิตต้องมีรูปเช็คค้ำ' : b.pay === CHEQUE ? 'บิลเช็คต้องมีรูปเช็ค' : 'บิลโอนต้องมีรูปสลิป'}<button class="btn full" data-act="slip" data-v="${b.bill}">${icon('cam')}${b.pay === TRANSFER ? 'แนบสลิปโอน' : 'แนบรูปเช็ค'}</button></div>` : '';
function slipDialog(b) {
  const q = b.pay !== TRANSFER;
  dialog(`<form>${head(q ? 'แนบรูปเช็ค' : 'แนบสลิปโอน')}<p>${esc(b.cust)} ยอด <b class="num">${money(b.net)}</b> บาท</p>${q ? chequeShot : shotBox}<p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">${q ? 'บันทึกรูปเช็ค' : 'บันทึกสลิป'}</button></form>`, d => {
    const f = $('form', d), img = shotReady(d); f.onsubmit = e => { e.preventDefault(); if (!img()) return void ($('.err', f).textContent = q ? 'กรุณาแนบรูปเช็ค' : 'กรุณาแนบรูปสลิป'); run(f, async () => { await flushFirst(); const r = await api('addSlip', b.bill, img()); mergeBill(r.bill); if (S.last && S.last.bill === b.bill) S.last = r.bill; saveBoot(); d.close(); toast(b.pay === CREDIT ? 'แนบรูปเช็คค้ำแล้ว' : q ? 'แนบรูปเช็คแล้ว รอเช็คเคลียร์' : 'แนบสลิปแล้ว รอออฟฟิศตรวจ'); render(); }); };
  });
}
function doneView() { const b = S.last; return `<div class="done"><div><h1>ขายสำเร็จ ${money(b.net)} บาท</h1><p class="mute">${esc(b.cust)} ชำระโดย${b.pay}${b.due ? ' ครบกำหนด ' + thDate(b.due) : ''}</p><div style="max-width:360px;margin-top:14px">${taxNote(b)}${chequeNote(b)}${slipBtn(b)}${shareBtns(b)}<button class="btn big full" style="margin-top:26px" data-act="next">ขายรายต่อไป</button></div></div><div id="rc"></div></div>`; }
let logo; const loadLogo = () => logo || (logo = new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = $('.rail img') ? $('.rail img').src : 'img/logo.png'; }));
const shots = {};
/** Closing text of a receipt, one entry per line typed in the settings tab. */
const footLines = () => String(S.boot.company.footer || '').split('\n').map(x => x.trim()).filter(Boolean);
let group; const loadGroup = () => group || (group = new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = window.CV_GROUP || 'img/group.webp'; }));
async function drawReceipt(b) {
  const L = await loadLogo(), G = await loadGroup(); await Promise.all(['500 24px Anuphan', '700 24px Anuphan'].map(f => document.fonts.load(f, 'กขA1').catch(() => 0)));
  const W = 720, P = 48, co = S.boot.company, cv = document.createElement('canvas'), g = cv.getContext('2d');
  const wrap = (t, w) => { const out = []; let cur = ''; const seg = window.Intl && Intl.Segmenter ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(t)].map(x => x.segment) : [...t]; seg.forEach(s => { if (cur && g.measureText(cur + s).width > w) { out.push(cur); cur = s.trimStart(); } else cur += s; }); if (cur) out.push(cur); return out; };
  const paint = real => {
    let y = 44; const T = (t, x, size, wt, col, al) => { g.font = `${wt || 500} ${size}px Anuphan, sans-serif`; g.fillStyle = col || '#22292E'; g.textAlign = al || 'left'; if (real) g.fillText(t, x, y); };
    const rule = () => { if (real) { g.strokeStyle = '#B9C1C6'; g.setLineDash([7, 6]); g.beginPath(); g.moveTo(P, y); g.lineTo(W - P, y); g.stroke(); } };
    if (real) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, cv.height); g.fillStyle = '#D8392F'; g.fillRect(0, 0, W, 12); }
    if (L) { const w = 200, h = w * L.height / L.width; if (real) g.drawImage(L, (W - w) / 2, y, w, h); y += h + 38; }
    T(co.name || 'J&N International Co., Ltd.', W / 2, 24, 700, 0, 'center'); y += 34;
    g.font = '500 20px Anuphan'; [...String(co.address || '').split('\n').flatMap(t => wrap(t.trim(), W - P * 2)), co.phone && 'โทร ' + co.phone, co.tax && 'เลขผู้เสียภาษี ' + co.tax].filter(Boolean).forEach(t => { T(t, W / 2, 20, 500, '#66727A', 'center'); y += 29; });
    y += 22; T(receiptTitle(b), W / 2, 32, 700, '#AE2820', 'center'); y += 46;
    [['เลขบิล', b.bill], ['วันที่', thDate(b.date) + ' ' + b.time + ' น.'], ['ลูกค้า', b.cust], ['พนักงานขาย', b.seller]].forEach(([k, v]) => { T(k, P, 22, 500, '#66727A'); g.font = '600 22px Anuphan'; wrap(v, W - P * 2 - 150).forEach(t => { T(t, W - P, 22, 600, 0, 'right'); y += 33; }); });
    y += 2; rule(); y += 38;
    b.lines.forEach(l => { g.font = '600 24px Anuphan'; const n = wrap(l.name, W - P * 2 - 170); T(money(l.total), W - P, 24, 700, 0, 'right'); n.forEach(t => { T(t, P, 24, 600); y += 32; }); T(money(l.qty) + ' ' + l.unit + ' × ' + money(l.price) + ' บาท' + (l.free ? '   แถม ' + money(l.free) + ' ' + l.unit : ''), P, 20, 500, '#66727A'); y += 40; });
    y -= 8; rule(); y += 40;
    if (b.disc) { T('รวม', P, 22); T(money(b.sub), W - P, 22, 500, 0, 'right'); y += 34; T('ส่วนลด', P, 22); T('-' + money(b.disc), W - P, 22, 500, 0, 'right'); y += 40; }
    y += 8; T('ยอดสุทธิ', P, 30, 700); T(money(b.net) + ' บาท', W - P, 38, 700, '#AE2820', 'right'); y += 44;
    T('ชำระโดย', P, 22); T(b.pay, W - P, 22, 600, 0, 'right'); y += 34;
    if (b.deliver && b.deliver !== b.date) { T('วันที่ส่งของ', P, 22); T(thDate(b.deliver), W - P, 22, 600, 0, 'right'); y += 34; }
    if (b.due) { T(b.pay === CHEQUE ? 'เช็คลงวันที่' : 'ครบกำหนดชำระ', P, 22); T(thDate(b.cheque && b.pay === CHEQUE && b.cheque.date || b.due), W - P, 22, 600, 0, 'right'); y += 34; }
    const A = b.pay === CREDIT ? billAccounts(b) : [account(b.account)].filter(Boolean);
    y += 6; rule(); y += 40; T(A.length ? 'โอนเข้าบัญชีในบิลนี้เท่านั้น' : b.pay === CASH ? 'บิลนี้ชำระเป็นเงินสด' : b.pay === CHEQUE ? (b.owed > 0 ? 'ชำระสมบูรณ์เมื่อเช็คผ่านแล้ว' : 'ชำระด้วยเช็ค เช็คผ่านแล้ว') : 'กรุณาถามเลขบัญชีจากออฟฟิศก่อนโอน', W / 2, 22, 700, '#AE2820', 'center'); y += 34;
    A.forEach(a => { g.font = '600 22px Anuphan'; wrap(accText(a), W - P * 2).forEach(t => { T(t, W / 2, 22, 600, 0, 'center'); y += 32; }); });
    g.font = '500 20px Anuphan'; wrap('ห้ามโอนเข้าบัญชีอื่นที่พนักงานแจ้งเอง' + (co.hotline ? ' หากพบ กรุณาโทรแจ้งออฟฟิศ' : ''), W - P * 2).forEach(t => { T(t, W / 2, 20, 500, '#66727A', 'center'); y += 30; });
    y += 20; footLines().forEach(l => { g.font = '600 22px Anuphan'; wrap(l, W - P * 2).forEach(t => { T(t, W / 2, 22, 600, 0, 'center'); y += 32; }); }); if (b.tax) { T('บริษัทจะออกใบกำกับภาษีเต็มรูปแบบให้ภายหลัง', W / 2, 20, 600, 0, 'center'); y += 30; } T('เอกสารนี้ไม่ใช่ใบกำกับภาษี', W / 2, 18, 500, '#66727A', 'center');
    if (G) { const w = 480, h = w * G.height / G.width; y += 30; if (real) g.drawImage(G, (W - w) / 2, y, w, h); y += h; }
    if (b.status !== OK && real) { g.save(); g.translate(W / 2, y / 2); g.rotate(-.4); g.font = '700 110px Anuphan'; g.globalAlpha = .22; g.fillStyle = '#AE2820'; g.textAlign = 'center'; g.fillText('ยกเลิก', 0, 0); g.restore(); }
    if (TEST && real) { g.save(); g.globalAlpha = .2; g.fillStyle = '#AE2820'; g.textAlign = 'center'; g.font = '700 84px Anuphan'; for (let k = 260; k < y; k += 330) { g.save(); g.translate(W / 2, k); g.rotate(-.35); g.fillText('ทดสอบ', 0, 0); g.restore(); } g.restore(); }
    return y + 40;
  };
  cv.width = W; cv.height = 10; const h = paint(false); cv.height = Math.ceil(h); paint(true);
  return new Promise(r => cv.toBlob(r, 'image/png'));
}
async function paintReceipt(b, el) {
  const blob = await drawReceipt(b); shots[b.bill] = new File([blob], 'ใบเสร็จ-' + b.bill + '.png', { type: 'image/png' });
  const rd = new FileReader(); rd.onload = () => { if (el.isConnected) el.innerHTML = `<img alt="ใบเสร็จ ${b.bill}" src="${rd.result}">`; }; rd.readAsDataURL(blob);
}
const findBill = id => (S.last && S.last.bill === id && S.last) || bills().concat(S.boot.credits, S.range ? S.range.bills : []).find(b => b.bill === id);
const lineText = t => window.open('https://line.me/R/share?text=' + encodeURIComponent(t), '_blank', 'noopener');
async function share(b) {
  const f = shots[b.bill];
  if (f && navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  lineText([TEST ? 'ทดสอบระบบ ไม่ใช่บิลจริง' : '', S.boot.company.name, receiptTitle(b) + ' ' + b.bill, 'วันที่ ' + thDate(b.date), 'ลูกค้า ' + b.cust, ...b.lines.map(l => `- ${l.name} ${money(l.qty)} ${l.unit} = ${money(l.total)}${l.free ? ' (แถม ' + money(l.free) + ')' : ''}`), b.deliver && b.deliver !== b.date ? 'วันที่ส่งของ ' + thDate(b.deliver) : '', b.disc ? 'ส่วนลด ' + money(b.disc) : '', 'ยอดสุทธิ ' + money(b.net) + ' บาท (' + b.pay + ')', b.pay === CHEQUE && b.cheque ? chequeText(b.cheque) : b.due ? 'ครบกำหนดชำระ ' + thDate(b.due) : '', ...payTo(b), ...footLines(), S.boot.company.phone ? 'โทร ' + S.boot.company.phone : ''].filter(Boolean).join('\n'));
}
/** Account lines for a text message about a bill that is not paid yet. */
function payTo(b) { const A = b.pay === CREDIT ? billAccounts(b) : []; return A.length ? ['โอนเข้าบัญชีนี้เท่านั้น', ...A.map(accText)] : []; }
function saveImage(b) { const f = shots[b.bill]; if (!f) return toast('กำลังสร้างรูป กรุณาแตะอีกครั้ง'); const u = URL.createObjectURL(f), a = document.createElement('a'); a.href = u; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
function mailDialog(b) {
  const c = customers().find(x => x.id === b.custId);
  dialog(`<form>${head('ส่งใบเสร็จทางอีเมล')}<label class="f" style="margin:0">อีเมลลูกค้า<input name="to" type="email" required value="${esc((c && c.email) || (S.last === b && S.lastMail) || '')}"></label><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">ส่งใบเสร็จ</button></form>`, d => {
    $('form', d).onsubmit = e => { e.preventDefault(); S.out.push({ type: 'email', bill: b.bill, to: e.target.to.value.trim() }); saveOut(); d.close(); toast(navigator.onLine ? 'กำลังส่งใบเสร็จ' : 'จะส่งใบเสร็จเมื่อมีอินเทอร์เน็ต'); flush(); };
  });
}
function billDialog(b) {
  const can = b.status === OK && !b.waiting && b.cancel !== 'รอตรวจ' && !((b.pay === CREDIT || b.pay === CHEQUE) && b.paid > 0);
  dialog(`<div class="in-d">${head('บิล ' + esc(b.cust))}<div class="done" style="grid-template-columns:1fr"><div id="rc2" style="max-width:320px;margin:auto"></div><div style="max-width:none">${taxNote(b)}${chequeNote(b)}${b.waiting ? '' : slipBtn(b)}${b.cancel === 'รอตรวจ' && b.status === OK ? '<div class="note" style="margin:0 0 10px">ส่งคำขอยกเลิกแล้ว รอออฟฟิศอนุมัติ บิลนี้ยังมีผลอยู่</div>' : ''}${b.cancel === 'ไม่อนุมัติ' ? '<div class="note r" style="margin:0 0 10px">ออฟฟิศไม่อนุมัติให้ยกเลิกบิลนี้</div>' : ''}${b.status === OK ? shareBtns(b) : ''}${b.waiting ? '<p class="mute" style="margin-top:12px">บิลนี้ยังรอส่งเข้าระบบ</p>' : ''}${b.toSend && b.status === OK && !b.waiting ? `<button class="btn full" data-act="sent" data-v="${b.bill}">ลูกค้าได้รับของแล้ว</button>` : ''}${b.status === OK && !b.waiting && (!b.tax || b.tax.status !== 'ออกแล้ว') ? `<button class="btn quiet full" data-act="tax" data-v="${b.bill}">${b.tax ? 'แก้ข้อมูลใบกำกับภาษี' : 'ขอใบกำกับภาษี'}</button>` : ''}${can ? `<button class="btn quiet full" data-act="void" data-v="${b.bill}">${me().admin ? 'ยกเลิกบิลนี้' : 'ขอยกเลิกบิล'}</button>` : ''}${b.note ? `<p class="mute small" style="margin-top:12px">หมายเหตุ: ${esc(b.note)}</p>` : ''}</div></div></div>`, d => paintReceipt(b, $('#rc2', d)));
}
function voidDialog(b) {
  dialog(`<form>${head(me().admin ? 'ยกเลิกบิล' : 'ขอยกเลิกบิล')}<p>บิล ${esc(b.cust)} ยอด ${money(b.net)} บาท ${me().admin ? 'สินค้าจะกลับเข้าสต๊อกรถ' : 'ออฟฟิศจะโทรถามร้านก่อนอนุมัติ ระหว่างนี้บิลและเงินสดที่ต้องฝากยังเหมือนเดิม'}</p><label class="f">เหตุผล<input name="why" required maxlength="200"></label><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">${me().admin ? 'ยกเลิกบิล' : 'ส่งคำขอ'}</button></form>`, d => {
    const f = $('form', d); f.onsubmit = e => { e.preventDefault(); run(f, async () => { const r = await api('voidSale', b.bill, f.why.value.trim()); mergeBill(r.bill); if (r.customer) mergeCust(r.customer); S.boot.stock = r.stock; if (r.trips) S.boot.trips = r.trips; saveBoot(); S.day = null; d.close(); toast(r.bill.status === OK ? 'ส่งคำขอแล้ว รอออฟฟิศอนุมัติ' : 'ยกเลิกบิลแล้ว'); render(); if (S.tab === 'check') loadChecks(); }); };
  });
}

/* ---------- my sales ---------- */
function period() {
  const a = S.at;
  if (S.per === 'day') return [a, a, a === today() ? 'วันนี้' : thDate(a)];
  if (S.per === 'week') { const w = (new Date(a).getUTCDay() + 6) % 7, f = addDays(a, -w); return [f, addDays(f, 6), thDate(f, 1) + ' ถึง ' + thDate(addDays(f, 6))]; }
  const f = a.slice(0, 8) + '01', d = new Date(f); d.setUTCMonth(d.getUTCMonth() + 1); const p = a.split('-');
  return [f, addDays(d.toISOString().slice(0, 10), -1), ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'][p[1] - 1] + ' ' + (+p[0] + 543)];
}
VIEW.mine = () => {
  const [f, t, label] = period(), far = f < S.boot.history.from;
  if (far && !(S.range && S.range.from <= f && S.range.to >= t)) { if (!S.rangeBusy) loadRange(f, t); return salesHead(label) + `<p class="empty">${S.rangeErr ? esc(S.rangeErr) : 'กำลังโหลดยอดขาย'}</p>`; }
  const B = (far ? S.range.bills : bills()).filter(b => b.date >= f && b.date <= t), G = B.filter(b => b.status === OK), sum = p => G.reduce((a, b) => a + (!p || b.pay === p ? b.net : 0), 0);
  let bars = '';
  if (S.per !== 'day') { const by = {}; G.forEach(b => { by[b.date] = (by[b.date] || 0) + b.net; }); const mx = Math.max(1, ...Object.values(by)), n = diffDays(t, f) + 1;
    bars = `<div class="bars" role="group" aria-label="ยอดขายรายวัน">${Array.from({ length: n }, (_, i) => { const k = addDays(f, i), v = by[k] || 0; return `<button class="${v ? '' : 'z'}" data-act="goday" data-v="${k}" aria-label="${thDate(k)} ${money(v)} บาท">${S.per === 'week' && v ? `<span class="num">${money(v)}</span>` : ''}<i style="height:${Math.round(v / mx * 84)}px"></i>${S.per === 'week' ? ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'][i] : (i === 0 || (i + 1) % 5 === 0) ? i + 1 : '&nbsp;'}</button>`; }).join('')}</div>`; }
  const wait = bills().filter(b => b.toSend && b.status === OK).sort((a, b) => a.deliver < b.deliver ? -1 : 1), goal = me().target;
  const send = wait.length ? `<div class="note"><b>รอส่งของ ${wait.length} บิล</b>${wait.map(b => `<button class="waitrow" data-act="bill" data-v="${b.bill}"><span class="grow">${esc(b.cust)}</span><span>${b.deliver < today() ? 'เลยกำหนด ' : ''}${thDate(b.deliver, 1)}</span></button>`).join('')}</div>` : '';
  const target = S.per === 'month' && goal ? `<div class="goal"><div class="row"><span class="grow">เป้าเดือนนี้ ${money(goal)} บาท</span><b class="num">${Math.floor(sum() / goal * 100)}%</b></div><div><i style="width:${Math.min(100, sum() / goal * 100)}%"></i></div></div>` : '';
  const part = (t, k) => { const X = G.filter(b => !!b.isNew === k); return `<div>${t}<b>${money(X.reduce((a, b) => a + b.net, 0))}</b><span class="mute small">${X.length} บิล</span></div>`; };
  const split = `<div class="figs two2 num">${part('ลูกค้าใหม่', true)}${part('ลูกค้าเก่า', false)}</div>`;
  const noSlip = bills().filter(b => needSlip(b) && !b.waiting);
  const slipNote = noSlip.length ? `<div class="note"><b>บิลที่ต้องแนบรูปสลิปหรือเช็ค ${noSlip.length} บิล</b>${noSlip.map(b => `<button class="waitrow" data-act="slip" data-v="${b.bill}"><span class="grow">${esc(b.cust)} <span class="num">${money(b.net)}</span></span><span>${b.slip === 'ไม่พบเงิน' ? 'ไม่พบเงิน ' : ''}${thDate(b.date, 1)}</span></button>`).join('')}</div>` : '';
  const wrong = bills().filter(b => b.tax && b.tax.status !== 'ออกแล้ว' && paidWrong(b));
  const wrongNote = wrong.length ? `<div class="note r"><b>บิลใบกำกับภาษีที่รับเงินผิดบัญชี ${wrong.length} บิล</b><br>กรุณาโทรหาออฟฟิศ${wrong.map(b => `<button class="waitrow" data-act="bill" data-v="${b.bill}"><span class="grow">${esc(b.cust)} <span class="num">${money(b.net)}</span></span><span>${thDate(b.date, 1)}</span></button>`).join('')}</div>` : '';
  return tripCard() + wrongNote + slipNote + send + salesHead(label) + `<div class="figs num"><div>ยอดขายรวม<b>${money(sum())}</b><span class="mute small">${G.length} บิล</span></div><div>เงินสด<b>${money(sum(CASH))}</b></div><div>โอน<b>${money(sum(TRANSFER))}</b></div><div>เครดิต<b>${money(sum(CREDIT))}</b></div>${sum(CHEQUE) ? `<div>เช็ค<b>${money(sum(CHEQUE))}</b></div>` : ''}</div>${split}${target}${bars}
    ${B.length ? `<ul class="list">${B.sort((a, b) => a.date + a.time < b.date + b.time ? 1 : -1).map(b => `<li><button data-act="bill" data-v="${b.bill}"><span class="grow"><b>${esc(b.cust)}</b> ${b.isNew ? '<span class="chip g">ลูกค้าใหม่</span>' : ''}<br><span class="mute small">${S.per === 'day' ? '' : thDate(b.date, 1) + ' '}${b.time} น. ${esc(b.lines.map(l => l.name + ' ' + money(l.qty) + ' ' + l.unit + (l.free ? ' แถม ' + money(l.free) : '')).join(', '))}</span></span>${b.toSend && b.status === OK ? '<span class="chip y">รอส่งของ</span>' : ''}${needSlip(b) || (b.pay === CHEQUE && b.status === OK && b.slip) ? `<span class="chip ${b.slip === 'ไม่พบเงิน' || b.slip === 'เช็คเด้ง' ? 'r' : b.slip === 'ผ่านแล้ว' ? 'g' : 'y'}">${b.slip === 'ผ่านแล้ว' ? 'เช็คผ่านแล้ว' : b.slip === 'รอเคลียร์' ? 'รอเช็คเคลียร์' : b.slip}</span>` : ''}${b.status === OK && b.cancel === 'รอตรวจ' ? '<span class="chip y">รออนุมัติยกเลิก</span>' : ''}${b.waiting && waiting().some(o => o.view.bill === b.bill) ? '<span class="chip y">รอส่ง</span>' : ''}<span class="chip ${b.status !== OK ? '' : b.pay === CREDIT ? 'r' : ''}">${b.status === OK ? b.pay : 'ยกเลิก'}</span><b class="num" ${b.status === OK ? '' : 'style="text-decoration:line-through"'}>${money(b.net)}</b></button></li>`).join('')}</ul>` : '<p class="empty">ยังไม่มีการขายในช่วงนี้</p>'}`;
};
/** The current selling trip with its commission, and the finished ones. The server works it out; unsent bills are not in it yet. */
function tripCard() {
  const u = me(); if (!u.van) return '';
  const L = S.boot.trips || [], open = L.find(t => !t.to), done = L.filter(t => t.to), R = S.boot.commission || {};
  const num = v => typeof v === 'number', comm = t => num(t.comm) ? money(t.comm) + ' บาท' : num(t.cOld) ? `${money(t.cOld)} บาท${t.isNew ? '<br><span class="mute small">ยังไม่รวมลูกค้าใหม่ รอกำหนดอัตรา</span>' : ''}` : 'ยังไม่ได้กำหนดอัตรา', mon = m => m ? MON[m.slice(5) - 1] + ' ' + (+m.slice(0, 4) + 543) : '';
  const n = waiting().length;
  return `<section class="trip"><div class="row wrap"><span class="grow"><b>${open ? 'ทริปนี้ เริ่ม ' + thDate(open.from) : 'ยังไม่ได้เริ่มทริป'}</b><br><span class="mute small">${open ? `ลูกค้าใหม่ ${money(open.isNew)} ลูกค้าเก่า ${money(open.old)} บาท จาก ${open.bills} บิล${n ? ` (รอส่งอีก ${n} บิล)` : ''}` : 'กดเริ่มทริปวันที่ออกขาย ถ้าลืม ระบบเริ่มให้ตั้งแต่บิลแรก'}</span></span><button class="btn ${open ? 'alt' : ''} sm" data-act="${open ? 'tripend' : 'tripstart'}">${open ? 'จบทริป' : 'เริ่มทริป'}</button></div>
    ${open ? `<div class="row" style="margin-top:8px"><span class="grow">ค่าคอมของทริปนี้${num(R.old) || num(R.isNew) ? `<br><span class="mute small">${num(R.isNew) ? `ใหม่ ${R.isNew}% ` : ''}${num(R.old) ? `เก่า ${R.old}% ` : ''}จากยอดหลังหักส่วนลด</span>` : ''}</span><b class="num right" id="comm">${comm(open)}</b></div>` : ''}
    ${done.length ? `<details><summary>ทริปที่จบแล้ว</summary>${done.map(t => `<div class="row" style="margin-top:8px"><span class="grow">${thDate(t.from, 1)} ถึง ${thDate(t.to)}<br><span class="mute small">ค่าคอมเดือน ${mon(t.month)} ยอด ${money(r2(t.isNew + t.old))} บาท</span></span><b class="num">${comm(t)}</b></div>`).join('')}</details>` : ''}</section>`;
}
function tripEndDialog() {
  const t = (S.boot.trips || []).find(x => !x.to); if (!t) return;
  const min = t.last || t.from;
  dialog(`<form>${head('จบทริป')}<p>ทริปเริ่ม ${thDate(t.from)} ระบบจะสรุปค่าคอมจากบิลทั้งหมดของทริปนี้</p><label class="f">วันที่จบทริป<input name="to" type="date" min="${min}" max="${today()}" value="${today()}" required></label><p class="mute small" style="margin-top:6px">จบแล้วแก้เองไม่ได้ ถ้าใส่ผิดให้แจ้งออฟฟิศ</p><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">จบทริป</button></form>`, d => {
    const f = $('form', d); f.onsubmit = e => { e.preventDefault(); run(f, async () => { await flushFirst(); S.boot.trips = await api('tripEnd', f.to.value); saveBoot(); d.close(); toast('จบทริปแล้ว'); render(); }); };
  });
}
const salesHead = label => `<div class="row wrap"><h1 class="grow">ยอดขายของฉัน</h1><div class="seg" role="group" aria-label="ช่วงเวลา">${[['day', 'วัน'], ['week', 'สัปดาห์'], ['month', 'เดือน']].map(([k, t]) => `<button data-act="per" data-v="${k}" aria-pressed="${S.per === k}">${t}</button>`).join('')}</div></div>
  <div class="row" style="margin-top:14px"><button class="btn quiet sm" data-act="prev">ก่อนหน้า</button><b class="grow" style="text-align:center;font-weight:650">${label}</b><button class="btn quiet sm" data-act="nextp" ${period()[1] >= today() ? 'disabled' : ''}>ถัดไป</button></div>`;
async function loadRange(f, t) { S.rangeBusy = true; S.rangeErr = ''; try { S.range = await api('history', f, t); } catch (e) { S.rangeErr = e.message; } if (S.tab === 'mine') render(); S.rangeBusy = false; }
function shift(n) { const [f] = period(); if (S.per === 'month') { const d = new Date(f); d.setUTCMonth(d.getUTCMonth() + n); S.at = d.toISOString().slice(0, 10); } else S.at = addDays(f, n * (S.per === 'day' ? 1 : 7)); if (S.at > today()) S.at = today(); S.rangeErr = ''; render(); }

/* ---------- credit ---------- */
VIEW.credit = () => {
  const L = credits();
  return `<h1>บิลที่ยังไม่ได้รับเงิน</h1>${L.length ? `<p class="mute">รวม ${L.length} บิล <b class="num" style="color:var(--ink)">${money(L.reduce((a, b) => a + b.owed, 0))}</b> บาท</p><ul class="list">${L.map(b => { const d = diffDays(b.due, today()), c = customers().find(x => x.id === b.custId);
    return `<li><div class="item wrap"><span class="grow" style="min-width:210px"><b>${esc(b.cust)}</b><br><span class="mute small">${c && c.phone ? `<a href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}" style="color:inherit">${esc(c.phone)}</a>, ` : ''}ครบกำหนด ${thDate(b.due)}${me().admin ? ', ' + esc(b.seller) : ''}</span></span>${b.cheque && b.cheque.status === 'เช็คเด้ง' && !b.hold ? '<span class="chip r">เช็คเด้ง</span>' : ''}<span class="chip ${toGet(b) <= 0 ? 'y' : d < 0 ? 'r' : d <= 3 ? 'y' : ''}">${toGet(b) <= 0 ? 'รอเช็คเคลียร์ ' + thDate(b.cheque.date || b.due, 1) : dueText(b.due)}</span><b class="num" style="min-width:90px;text-align:right">${money(b.owed)}</b>${toGet(b) <= 0 ? '' : `<button class="btn alt sm" data-act="remind" data-v="${b.bill}">เตือนทาง LINE</button>`}<button class="btn sm" data-act="pay" data-v="${b.bill}" ${toGet(b) <= 0 ? 'hidden' : ''} ${b.waiting && waiting().some(o => o.view.bill === b.bill) ? 'disabled' : ''}>รับชำระ</button></div></li>`; }).join('')}</ul>` : '<p class="empty">ไม่มีบิลเครดิตค้างชำระ</p>'}`;
};
function payDialog(b) {
  let how = CASH; const id = uid('P');
  dialog(`<form>${head('รับชำระเครดิต')}<p>${esc(b.cust)} ค้าง <b class="num">${money(toGet(b))}</b> บาท</p><label class="f">จำนวนเงินที่รับ (บาท)<input name="amt" class="in money num" inputmode="decimal" value="${toGet(b)}" required></label><div class="seg" style="margin-top:14px" role="group" aria-label="วิธีรับเงิน">${[CASH, TRANSFER, CHEQUE].map(p => `<button type="button" data-p="${p}" aria-pressed="${p === CASH}">${p}</button>`).join('')}</div><p class="mute small" style="margin-top:8px">เงินสดที่เก็บได้จะรวมในยอดที่ต้องฝากวันนี้</p><div id="tr" hidden>${accPick(billAccounts(b), b.tax ? 'ขอใบกำกับภาษี ต้องโอนเข้าบัญชีบริษัท' : 'ลูกค้าโอนเข้าบัญชีไหน', b.tax)}${shotBox}</div><div id="cq" hidden>${chequeBox}${chequeShot}</div><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:14px">บันทึกรับชำระ</button></form>`, d => {
    d.addEventListener('click', e => { const p = e.target.closest('[data-p]'); if (p) { how = p.dataset.p; d.querySelectorAll('[data-p]').forEach(x => x.setAttribute('aria-pressed', x === p)); $('#tr', d).hidden = how !== TRANSFER; $('#cq', d).hidden = how !== CHEQUE; } });
    const f = $('form', d), img = shotReady($('#tr', d)), cimg = shotReady($('#cq', d)); f.onsubmit = e => { e.preventDefault(); const chq = how === CHEQUE ? chequeRead(f) : null, cerr = chq && (chequeError(chq) || (cimg() ? '' : 'กรุณาแนบรูปเช็ค')); if (cerr) return void ($('.err', f).textContent = cerr); if (how === CASH && b.tax) return void ($('.err', f).textContent = TAX_CASH); if (how === TRANSFER && !picked(f)) return void ($('.err', f).textContent = 'กรุณาเลือกบัญชีที่ลูกค้าโอนเข้า'); if (how === TRANSFER && !img()) return void ($('.err', f).textContent = 'กรุณาแนบรูปสลิปโอน'); run(f, async () => { const amount = r2(parseFloat(f.amt.value.replace(/,/g, ''))); const r = await api('pay', { id, bill: b.bill, amount, how, ...(how === TRANSFER ? { photo: img(), account: picked(f) } : chq ? { photo: cimg(), cheque: chq } : {}) }); S.boot.credits = r.credits; mergeBill(r.bill); if (!chq && !S.boot.history.pays.some(p => p.id === id)) S.boot.history.pays.push({ id, date: today(), bill: b.bill, cust: b.cust, amount, how }); saveBoot(); S.day = null; d.close(); toast(chq ? 'บันทึกเช็คแล้ว รอเช็คเคลียร์' : r.bill.cheque && r.bill.cheque.status === BACK ? 'รับชำระครบแล้ว กรุณาคืนเช็คค้ำให้ลูกค้า' : 'บันทึกรับชำระแล้ว'); render(); }); };
  });
}

/* ---------- van stock ---------- */
VIEW.stock = () => {
  if (!me().van) return '<div class="note">บัญชีนี้ยังไม่ได้ผูกกับรถ</div>';
  const P = S.boot.products;
  if (S.count) return `<form class="narrow" id="cform"><h1>นับสต๊อกบนรถ</h1><p class="mute">ใส่จำนวนที่นับได้จริง สินค้าที่ไม่ได้นับให้เว้นว่าง ถ้าไม่มีของเลยให้ใส่ 0</p><table><tr><th>สินค้า</th><th>กล่อง</th><th>เศษ</th></tr>${P.map(p => `<tr><td>${esc(p.name)}</td><td style="width:120px">${p.per > 1 ? `<input class="in num" style="margin:0" inputmode="numeric" data-c="${esc(p.code)}" data-k="${p.per}" value="${esc(S.count[p.code + ':c'] || '')}" aria-label="${esc(p.name)} กล่อง">` : ''}</td><td style="width:150px"><div class="row" style="gap:6px"><input class="in num" style="margin:0" inputmode="numeric" data-c="${esc(p.code)}" data-k="1" value="${esc(S.count[p.code + ':p'] || '')}" aria-label="${esc(p.name)} ${esc(p.piece)}"><span class="small">${esc(p.piece)}</span></div></td></tr>`).join('')}</table><p class="err" role="alert"></p><div class="row" style="margin-top:18px"><button type="button" class="btn quiet" data-act="nocount">ยกเลิก</button><button class="btn grow" type="submit">บันทึกยอดนับ</button></div></form>`;
  const shown = P.filter(p => stockOf(p.name) || p.casePrice > 0 || p.piecePrice > 0);
  return `<div class="narrow"><div class="row wrap"><h1 class="grow">สต๊อกบนรถ ${esc(me().van)}</h1><button class="btn quiet sm" data-act="restock">${S.busy ? 'กำลังอัปเดต' : 'อัปเดต'}</button></div><p class="mute">ของที่โรงงานบันทึกขึ้นรถจะเข้ามาเองภายใน 10 นาที</p>
    <table class="num"><tr><th>สินค้า</th><th class="right">คงเหลือ</th></tr>${shown.map(p => { const n = stockOf(p.name); return `<tr><td>${esc(p.name)}</td><td class="right" style="font-weight:650${n < 0 ? ';color:var(--deep)' : ''}">${qtyText(n, p)}</td></tr>`; }).join('')}</table>
    <div class="row wrap" style="margin-top:20px"><button class="btn" data-act="count">นับสต๊อก</button><button class="btn alt" data-act="damage">แจ้งสินค้าเสียหาย</button></div></div>`;
};
async function submitCount(f) {
  const c = {}; f.querySelectorAll('[data-c]').forEach(i => { const v = i.value.trim(); if (v !== '') c[i.dataset.c] = (c[i.dataset.c] || 0) + Number(v) * i.dataset.k; });
  await run(f, async () => { await flushFirst(); S.boot.stock = await api('stockCount', { id: S.count.id, counts: c }); saveBoot(); S.count = null; toast('บันทึกยอดนับแล้ว'); render(); });
}
function damageDialog() {
  const id = uid('D');
  dialog(`<form>${head('แจ้งสินค้าเสียหาย')}<label class="f" style="margin:0">สินค้า<select name="code">${S.boot.products.map(p => `<option value="${esc(p.code)}">${esc(p.name)} (${esc(p.piece)})</option>`).join('')}</select></label><label class="f">จำนวน (กระป๋องหรือขวด)<input name="n" class="num" inputmode="numeric" required></label><label class="f">สาเหตุ<input name="note" required maxlength="200"></label><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">ตัดออกจากสต๊อก</button></form>`, d => {
    const f = $('form', d); f.onsubmit = e => { e.preventDefault(); run(f, async () => { S.boot.stock = await api('stockDamage', { id, code: f.code.value, pieces: Number(f.n.value), note: f.note.value.trim() }); saveBoot(); d.close(); toast('ตัดสต๊อกแล้ว'); render(); }); };
  });
}
async function flushFirst() { if (S.out.some(o => o.type === 'sale')) { while (S.syncing) await new Promise(r => setTimeout(r, 200)); await flush(); if (waiting().length) throw new ApiError('ยังมีบิลที่รอส่ง กรุณาต่ออินเทอร์เน็ตแล้วลองอีกครั้ง'); } }

/* ---------- end of day ---------- */
VIEW.day = () => {
  const miss = missedDays().filter(d => d !== S.dayAt), k = S.dayAt;
  if (!S.day || S.day.date !== k) { if (!S.dayBusy) loadDay(k); }
  const D = S.day && S.day.date === k ? S.day : null, t = D && D.totals, s = D && D.sent;
  const sum = S.slips.reduce((a, x) => ({ d: a.d + (parseFloat(x.amount) || 0), f: a.f + (parseFloat(x.fee) || 0) }), { d: 0, f: 0 });
  return `<div class="narrow">${miss.map(d => `<button class="note" style="width:100%;text-align:left" data-act="dayat" data-v="${d}">ยังไม่ได้ส่งยอดวันที่ <b>${thDate(d)}</b> แตะเพื่อส่งย้อนหลัง</button>`).join('')}
    <div class="row wrap"><h1 class="grow">ส่งยอด${k === today() ? 'วันนี้' : 'วันที่ ' + thDate(k)}</h1>${k === today() ? '' : '<button class="btn quiet sm" data-act="dayat" data-v="">กลับไปวันนี้</button>'}</div>
    ${!D ? `<p class="empty">${S.dayErr ? esc(S.dayErr) + '<br><br><button class="btn" data-act="dayretry">ลองอีกครั้ง</button>' : 'กำลังโหลดยอด'}</p>` : `
    ${s ? `<div class="note ${s.diff ? 'r' : 'g'}" style="margin-top:14px"><b style="font-size:20px">${s.diff ? 'ยอดฝาก' + s.result + ' ' + money(Math.abs(s.diff)) + ' บาท' : 'ส่งยอดแล้ว ยอดตรงกัน'}</b><br>ฝาก ${money(s.deposit)} บาท ค่าธรรมเนียม ${money(s.fee)} บาท สลิป ${s.slips} ใบ${(s.bank || []).length ? '<br>' + (s.bank.includes('ไม่พบเงิน') ? 'ออฟฟิศไม่พบเงินฝากบางรายการ กรุณาติดต่อออฟฟิศ' : s.bank.every(x => x === 'เงินเข้าแล้ว') ? 'ออฟฟิศตรวจแล้ว เงินเข้าบัญชีครบ' : 'รอออฟฟิศตรวจกับธนาคาร') : ''}${s.diff < 0 ? '<br>ถ้าฝากเพิ่ม ให้แนบสลิปใบใหม่ด้านล่าง' : ''}</div>` : ''}
    <table class="num" style="margin-top:10px"><tr><td>ขายเงินสด</td><td class="right">${money(t.cash)}</td></tr><tr><td>เก็บเงินเครดิตเป็นเงินสด</td><td class="right">${money(t.collected)}</td></tr><tr class="tot"><td>เงินสดที่ต้องฝาก</td><td class="right" style="font-size:28px;color:var(--deep)">${money(t.due)}</td></tr></table>
    <p class="mute small">ยอดขายทั้งวัน ${money(t.total)} บาท จาก ${t.bills} บิล (โอน ${money(t.transfer)} เครดิตและเช็ค ${money(t.credit)})</p>
    ${S.slips.map((x, i) => `<div class="slipcard"><label class="shot">${x.photo ? `<img src="${x.photo}" alt="สลิปใบที่ ${i + 1}">` : `<span>${icon('cam').replace('<svg', '<svg width="34" height="34"')}<br>ถ่ายหรือเลือกรูปสลิป</span>`}<input type="file" accept="image/*" data-shot="${i}"></label><div><div class="row"><b class="grow">สลิปใบที่ ${i + 1}</b><button class="btn quiet sm" data-act="rmslip" data-v="${i}">ลบ</button></div><label class="f" style="margin-top:6px">ยอดฝาก (บาท)<input class="num" inputmode="decimal" data-sl="amount" data-i="${i}" value="${esc(x.amount)}"></label><label class="f">ค่าธรรมเนียม (บาท)<input class="num" inputmode="decimal" data-sl="fee" data-i="${i}" value="${esc(x.fee)}"></label>${depositAccounts().length ? `<label class="f">ฝากเข้าบัญชี<select data-sa="${i}"><option value="">เลือกบัญชี</option>${depositAccounts().map(a => `<option value="${esc(a.id)}" ${x.account === a.id || depositAccounts().length === 1 ? 'selected' : ''}>${esc(a.id)}</option>`).join('')}</select></label>` : ''}</div></div>`).join('')}
    ${SHOT_TIP}<button class="btn alt full" style="margin-top:14px" data-act="addslip">${icon('plus')}เพิ่มสลิปฝากเงิน</button>
    ${S.slips.length ? `<div class="sum" style="margin-top:10px"><span id="daysum">${daySum(t, s, sum)}</span></div>` : ''}
    <form id="dform"><label class="f">หมายเหตุ (ไม่บังคับ)<input name="note" maxlength="300" value="${esc(S.dayNote || '')}"></label><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px" ${S.slips.length || (!s && !t.due) ? '' : 'disabled'}>${s ? 'ส่งสลิปเพิ่ม' : 'ส่งยอด'}</button></form>`}</div>`;
};
function daySum(t, s, sum) { const dep = sum.d + (s ? s.deposit : 0), fee = sum.f + (s ? s.fee : 0), d = r2(dep + fee - t.due); return Math.abs(d) < .01 || Math.abs(dep - t.due) < .01 ? '<span style="color:var(--ok)">ยอดฝากตรงกับยอดขาย</span>' : `<span style="color:var(--deep)">ยอดฝากรวมค่าธรรมเนียม${d < 0 ? 'ขาด' : 'เกิน'} ${money(Math.abs(d))} บาท</span>`; }
async function loadDay(k) { S.dayBusy = true; S.dayErr = ''; try { await flushFirst(); S.day = { date: k, ...await api('dayStatus', k) }; } catch (e) { S.dayErr = e.message; } if (S.tab === 'day' && me()) render(); S.dayBusy = false; }
function shrink(file) { return new Promise((ok, no) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { const s = Math.min(1, 1400 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = Math.round(i.width * s); c.height = Math.round(i.height * s); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', .78)); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('เปิดรูปนี้ไม่ได้ กรุณาเลือกรูปอื่น')); }; i.src = u; }); }

/* ---------- head office checks (admins only; the server builds the list) ---------- */
const by = (L, f) => { const m = new Map(); L.forEach(x => { const k = f(x); m.set(k, (m.get(k) || []).concat(x)); }); return [...m]; };
const tel = p => p ? `<a href="tel:${esc(String(p).replace(/[^\d+]/g, ''))}">${esc(p)}</a>` : 'ไม่มีเบอร์';
VIEW.check = () => {
  const C = S.checks;
  if (!C) { if (!S.checkBusy) loadChecks(); return `<h1>ตรวจสอบ</h1><p class="empty">${S.checkErr ? esc(S.checkErr) + '<br><br><button class="btn" data-act="recheck">ลองอีกครั้ง</button>' : 'กำลังโหลด'}</p>`; }
  const sec = (t, n, body, none) => `<section class="chk"><h2>${t} <span class="chip ${n ? 'y' : 'g'} num">${n}</span></h2>${n ? body : `<p class="mute">${none}</p>`}</section>`;
  return `<div class="narrow"><div class="row"><h1 class="grow">ตรวจสอบ</h1><button class="btn sm" data-act="credits">อนุมัติเครดิต</button><button class="btn quiet sm" data-act="recheck">${S.checkBusy ? 'กำลังโหลด' : 'อัปเดต'}</button></div>
    ${sec('ร้านใหม่ที่รออนุมัติ', (C.shops || []).length, `<ul class="list">${(C.shops || []).map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.name)}</b> ${tel(x.phone)}<br><span class="mute small">${esc([x.contact, x.address, x.province, x.region && 'ภาค' + x.region].filter(Boolean).join(', '))}</span><br><span class="mute small">${thDate(x.date, 1)} ${esc(x.seller)} เพิ่ม ซื้อแล้ว ${money(x.bills)} บิล ${money(x.total)} บาท</span>${x.like.map(y => `<br><span class="chip r">${esc(y.why)}</span> <span class="small">${esc(y.name)} ${esc([y.phone, y.province || y.region, y.id].filter(Boolean).join(', '))}</span>`).join('')}</span><button class="btn alt sm" data-act="noshop" data-v="${esc(x.id)}">ไม่อนุมัติ</button><button class="btn sm" data-act="okshop" data-v="${esc(x.id)}">อนุมัติ</button></div></li>`).join('')}</ul>`, 'ไม่มีร้านใหม่')}
    ${sec('คำขอยกเลิกบิล', C.voids.length, `<ul class="list">${C.voids.map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.cust)}</b> ${tel(x.phone)}<br><span class="mute small">${thDate(x.date, 1)} ${esc(x.seller)} ${esc(x.pay)} เลขบิล ${esc(x.bill)}</span><br>เหตุผล: ${esc(x.why)}</span><b class="num">${money(x.amount)}</b><button class="btn alt sm" data-act="novoid" data-v="${esc(x.id)}">ไม่อนุมัติ</button><button class="btn sm" data-act="okvoid" data-v="${esc(x.id)}">อนุมัติ</button></div></li>`).join('')}</ul>`, 'ไม่มีคำขอ')}
    ${sec('เงินที่ต้องหาในบัญชีธนาคาร', C.slips.length, by(C.slips, x => x.account || 'ไม่ได้ระบุบัญชี').map(([a, L]) => `<h3>${esc(a)} <span class="mute num">${money(L.reduce((s, x) => s + x.amount, 0))} บาท</span></h3><ul class="list">${L.map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.cust || x.seller)}</b> ${x.missing ? '<span class="chip r">ไม่พบเงิน</span>' : ''}<br><span class="mute small">${thDate(x.date, 1)} ${esc(x.kind)} ${x.cust ? esc(x.seller) : ''} ${esc(x.ref)}</span>${x.note ? '<br><span class="small">' + esc(x.note) + '</span>' : ''}</span>${x.urls.length ? x.urls.map((u, i) => `<a class="btn quiet sm" href="${esc(u)}" target="_blank" rel="noopener">ดูสลิป${x.urls.length > 1 ? ' ' + (i + 1) : ''}</a>`).join('') : '<span class="chip r">ยังไม่มีสลิป</span>'}<b class="num" style="min-width:80px;text-align:right">${money(x.amount)}</b>${x.missing ? '' : `<button class="btn alt sm" data-act="nomoney" data-v="${esc(x.id)}">ไม่พบเงิน</button>`}<button class="btn sm" data-act="money" data-v="${esc(x.id)}">เงินเข้าแล้ว</button></div></li>`).join('')}</ul>`).join(''), 'ตรวจครบแล้ว')}
    ${sec('เช็คที่รอเคลียร์และเช็คค้ำเครดิต', (C.cheques || []).length, `<p class="mute">รวม <b class="num" style="color:var(--ink)">${money((C.cheques || []).reduce((a, x) => a + x.amount, 0))}</b> บาท ยังไม่นับเป็นเงินที่ได้รับ</p><ul class="list">${(C.cheques || []).map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.cust)}</b> ${x.guar ? '<span class="chip">ค้ำเครดิต</span> ' : ''}<span class="chip ${x.on > today() ? '' : x.on < today() ? 'r' : 'y'}">${x.on ? (x.on > today() ? 'ขึ้นเงินได้ ' : x.on < today() ? 'เลยวันที่บนเช็ค ' : 'ถึงกำหนด ') + thDate(x.on, 1) : 'ไม่มีวันที่'}</span><br>${esc(x.bank)} เลขที่ <span class="num">${esc(x.no)}</span><br><span class="mute small">รับเมื่อ ${thDate(x.date, 1)} ${esc(x.seller)} เลขบิล ${esc(x.bill)}</span></span>${x.url ? `<a class="btn quiet sm" href="${esc(x.url)}" target="_blank" rel="noopener">ดูเช็ค</a>` : '<span class="chip r">ยังไม่มีรูปเช็ค</span>'}<b class="num" style="min-width:80px;text-align:right">${money(x.amount)}</b><button class="btn alt sm" data-act="chqbad" data-v="${esc(x.id)}">เช็คเด้ง</button>${x.on > today() ? '' : `<button class="btn sm" data-act="chqok" data-v="${esc(x.id)}">เช็คผ่านแล้ว</button>`}</div></li>`).join('')}</ul>`, 'ไม่มีเช็ครอเคลียร์')}
    ${clockView(C.clock)}
    ${sec('ใบกำกับภาษีที่ต้องออก', (C.taxes || []).length, `<ul class="list">${(C.taxes || []).map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.name || x.cust)}</b><br><span class="num">${esc(x.tax)}</span> ${esc(x.branch)}<br><span class="small">${esc(x.address)}</span><br><span class="mute small">${thDate(x.date, 1)} ${esc(x.seller)} ร้าน ${esc(x.cust)} เลขบิล ${esc(x.id)}</span></span><b class="num">${money(x.amount)}</b><button class="btn sm" data-act="taxdone" data-v="${esc(x.id)}">ออกแล้ว</button></div></li>`).join('')}</ul>`, 'ไม่มีบิลที่รอใบกำกับภาษี')}
    ${sec('เรื่องที่ควรถาม', C.alerts.length, '<p class="mute small">เป็นเหตุผลให้ถาม ยังไม่ใช่หลักฐานว่าทำผิด</p>' + by(C.alerts, x => x.t).map(([t, L]) => `<details><summary><b>${esc(t)}</b> <span class="chip num">${L.length}</span></summary><ul class="list">${L.map(x => `<li><div class="item"><span class="grow">${esc(x.d)}<br><span class="mute small">${thDate(x.date, 1)} ${esc(x.seller)}</span></span></div></li>`).join('')}</ul></details>`).join(''), 'ไม่มีเรื่องผิดปกติ')}
    ${sec('ร้านที่ควรโทรหา', C.calls.length, `<ul class="list">${C.calls.map(x => `<li><div class="item wrap"><span class="grow" style="min-width:230px"><b>${esc(x.name)}</b> <span class="chip ${x.why === 'ร้านใหม่' ? 'g' : ''}">${esc(x.why)}</span><br>${tel(x.phone)}${x.typed ? ' <span class="mute small">เบอร์ที่พนักงานใส่เอง</span>' : ''}<br><span class="mute small">${thDate(x.date, 1)} ${esc(x.seller)} ${esc(x.pay)}${x.owed ? ' ค้าง ' + money(x.owed) : ''}</span></span><b class="num">${money(x.amount)}</b></div></li>`).join('')}</ul>`, 'ยังไม่มีร้านให้โทร')}</div>`;
};
/** One day of clock times and places, seller by seller. */
function clockView(K) {
  if (!K) return '';
  const nav = (v, t, off) => `<button class="btn quiet sm" data-act="clockday" data-v="${v}" ${off ? 'disabled' : ''}>${t}</button>`;
  return `<section class="chk"><h2>ลงเวลาและตำแหน่ง</h2><div class="row wrap" style="margin:8px 0">${nav(-1, 'วันก่อน')}<b>${thDate(K.date)}</b>${nav(1, 'วันถัดไป', K.date >= today())}</div>
    ${K.people.length ? K.people.map(u => `<details><summary><b>${esc(u.seller)}</b> <span class="chip ${u.in ? 'g' : 'y'}">${u.in ? 'เข้า ' + u.in + ' น.' : 'ยังไม่ลงเวลาเข้างาน'}</span>${u.out ? ` <span class="chip">ออก ${u.out} น.</span>` : ''} <span class="mute small">${u.bills} บิล</span></summary>${u.items.length ? `<ul class="list">${u.items.map(x => `<li><div class="item"><span class="grow"><b class="num">${x.time}</b> ${esc(x.kind)}${x.cust ? ' ' + esc(x.cust) : ''}${x.note ? '<br><span class="small" style="color:var(--deep)">' + esc(x.note) + '</span>' : ''}${x.url ? `<br><span class="mute small">คลาดเคลื่อนได้ ${money(x.acc)} เมตร</span>` : ''}</span>${x.url ? `<a class="btn quiet sm" href="${esc(x.url)}" target="_blank" rel="noopener">ดูแผนที่</a>` : ''}</div></li>`).join('')}</ul>` : '<p class="mute">ไม่มีรายการในวันนี้</p>'}</details>`).join('') : '<p class="mute">ยังไม่มีพนักงานที่ผูกกับรถ</p>'}</section>`;
}
async function loadChecks() { S.checkBusy = true; S.checkErr = ''; try { S.checks = await api('checks'); } catch (e) { S.checkErr = e.message; S.checks = null; } S.checkBusy = false; if (S.tab === 'check' && me() && !$('dialog[open]')) render(); }
/** A decision on one item. The reason is asked for only where the server needs one. */
function decide(title, text, label, button, fn) {
  dialog(`<form>${head(title)}<p>${text}</p>${label ? `<label class="f">${label}<input name="why" required maxlength="200"></label>` : ''}<p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:16px">${button}</button></form>`, d => {
    const f = $('form', d); f.onsubmit = e => { e.preventDefault(); run(f, async () => { const c = await fn(label ? f.why.value.trim() : ''); d.close(); toast('บันทึกแล้ว'); if (c && c.voids) { S.checks = c; render(); } else await loadChecks(); }); };
  });
}
const chkItem = (k, id) => S.checks[k].find(x => x.id === id), chkText = x => `${esc(x.cust || x.seller)} ยอด <b class="num">${money(x.amount)}</b> บาท`;

/** Head office gives a shop credit days. The seller's tablet gets them the next time it loads. */
function creditDialog() {
  let c = null; const q = v => v.trim().toLowerCase();
  dialog(`<form>${head('อนุมัติเครดิต')}<label class="f" style="margin:0">ร้าน<input name="q" type="search" autocomplete="off" placeholder="พิมพ์ชื่อร้านหรือเบอร์โทร"></label><ul class="list" id="cl"></ul><div id="cf" hidden><div class="two"><label class="f">เครดิต (วัน)<input name="days" class="num" inputmode="numeric" maxlength="3"></label><label class="f">ใครอนุมัติ<input name="who" maxlength="120" placeholder="ชื่อคนที่อนุมัติ"></label></div><p class="mute small" style="margin-top:6px">ใส่ 0 เพื่อยกเลิกเครดิตของร้าน ระบบเก็บประวัติทุกครั้ง</p></div><p class="err" role="alert"></p><button class="btn big full" type="submit" style="margin-top:14px">บันทึก</button></form>`, d => {
    const f = $('form', d), list = () => { const t = q(f.q.value), n = t.replace(/\D/g, ''); $('#cl', d).innerHTML = c || t.length < 2 ? '' : customers().filter(x => x.name.toLowerCase().includes(t) || (n.length > 2 && String(x.phone).replace(/\D/g, '').includes(n))).slice(0, 6).map(x => `<li><button type="button" data-pick="${esc(x.id)}"><span class="grow"><b>${esc(x.name)}</b><br><span class="mute small">${esc([x.province, x.phone].filter(Boolean).join(', '))}</span></span><span class="chip">${x.creditDays ? 'เครดิต ' + x.creditDays + ' วัน' : 'ไม่มีเครดิต'}</span></button></li>`).join('') || '<li class="empty">ไม่พบร้านนี้</li>'; };
    f.q.oninput = () => { c = null; $('#cf', d).hidden = true; list(); };
    $('#cl', d).onclick = e => { const b = e.target.closest('[data-pick]'); if (!b) return; c = customers().find(x => x.id === b.dataset.pick); f.q.value = c.name; $('#cf', d).hidden = false; f.days.value = c.creditDays || ''; list(); f.days.focus(); };
    f.onsubmit = e => { e.preventDefault(); const er = $('.err', f), n = Number(f.days.value);
      if (!c) return void (er.textContent = 'กรุณาเลือกร้านจากรายชื่อ');
      if (f.days.value.trim() === '' || !Number.isInteger(n) || n < 0 || n > (S.boot.maxCredit || 30)) return void (er.textContent = 'ใส่จำนวนวัน 0 ถึง ' + (S.boot.maxCredit || 30));
      if (!f.who.value.trim()) return void (er.textContent = 'กรุณาใส่ชื่อผู้อนุมัติ');
      run(f, async () => { mergeCust(await api('setCredit', c.id, n, f.who.value.trim())); saveBoot(); d.close(); toast(n ? 'อนุมัติเครดิต ' + n + ' วันแล้ว' : 'ยกเลิกเครดิตแล้ว'); render(); }); };
  });
}

/* ---------- problems, sign-out ---------- */
function problems() {
  dialog(`<div class="in-d">${head('รายการที่ส่งไม่ผ่าน')}<p>รายการเหล่านี้ยังไม่เข้าระบบ แก้สาเหตุแล้วกดส่งใหม่ หรือแจ้งผู้ดูแล</p><ul class="list">${S.bad.map((o, i) => `<li><div class="item wrap"><span class="grow"><b>${o.type === 'sale' ? esc(o.view.cust) + ' ' + money(o.view.net) + ' บาท' : o.type === 'clock' ? 'ลงเวลา' + esc(o.p.kind) : 'อีเมลใบเสร็จถึง ' + esc(o.to)}</b><br><span class="small" style="color:var(--deep)">${esc(o.error)}</span></span>${o.type === 'email' ? `<button class="btn quiet sm" data-act="dropbad" data-v="${i}">ลบ</button>` : ''}<button class="btn sm" data-act="retry" data-v="${i}">ส่งใหม่</button></div></li>`).join('')}</ul></div>`);
}
async function logout() {
  if (S.out.length) { toast('กำลังส่งข้อมูลที่ค้างอยู่'); await flush(); }
  if (S.out.length || S.bad.length) return toast('ยังมีรายการที่ยังไม่เข้าระบบ กรุณาส่งให้ครบก่อนออกจากระบบ');
  wipe(); try { google.accounts.id.disableAutoSelect(); } catch (e) {}
  S.last = null; gate();
}

/* ---------- events ---------- */
const ACT = {
  tab: v => { S.tab = v; S.last = null; S.open = false; S.count = null; if (v === 'mine') S.at = today(); if (v === 'day') { S.day = null; } if (v === 'check') { S.checks = null; S.checkErr = ''; } render(); $('.main').scrollTop = 0; },
  cust: v => { findPlace(); S.cust = customers().find(c => c.id === v); S.find = ''; render(); }, nocust: () => { S.cust = null; S.open = false; render(); }, newcust: newCustDialog,
  add: v => itemDialog(v),
  inc: v => { S.cart[v].qty++; render(); }, dec: v => { if (--S.cart[v].qty < 1) S.cart.splice(v, 1); if (!S.cart.length) S.open = false; render(); },
  openbill: () => { S.open = true; render(); }, closebill: () => { S.open = false; render(); }, checkout: checkoutDialog, deal: v => itemDialog(S.cart[v].code, S.cart[v].unit),
  sent: async (v, el) => { el.disabled = true; try { const r = await api('delivered', v); mergeBill(r.bill); saveBoot(); $('dialog').close(); toast('บันทึกว่าส่งของแล้ว'); render(); } catch (e) { el.disabled = false; toast(e.message); } }, next: () => { S.last = null; render(); },
  share: v => share(findBill(v)), mail: v => mailDialog(findBill(v)), save: v => saveImage(findBill(v)), bill: v => billDialog(findBill(v)), void: v => voidDialog(findBill(v)),
  kind: v => { S.kind = v; render(); },
  per: v => { S.per = v; render(); }, prev: () => shift(-1), nextp: () => shift(1), goday: v => { if (v <= today()) { S.per = 'day'; S.at = v; render(); } },
  pay: v => payDialog(findBill(v)), remind: v => { const b = findBill(v), d = diffDays(b.due, today()); lineText(`${TEST ? 'ทดสอบระบบ ไม่ใช่บิลจริง\n' : ''}เรียนคุณลูกค้า ${b.cust}\n${S.boot.company.name || 'J&N International'} ขอแจ้งยอดชำระค่าสินค้า บิลเลขที่ ${b.bill} จำนวน ${money(b.owed)} บาท ${d < 0 ? 'ครบกำหนดแล้วเมื่อวันที่ ' : 'จะครบกำหนดวันที่ '}${thDate(b.due)}\n${payTo(b).map(x => x + '\n').join('')}รบกวนเตรียมชำระเงินด้วยนะคะ ขอบคุณค่ะ`); },
  test: v => { if (S.syncing) return toast('กำลังส่งบิล กรุณารอสักครู่'); setTest(v); },
  slip: v => slipDialog(findBill(v)), recheck: () => { if (S.checkBusy) return; S.checks = null; S.checkErr = ''; render(); },
  okshop: v => { const x = chkItem('shops', v); decide('อนุมัติร้านใหม่', `${esc(x.name)}${x.like.length ? '<br><b style="color:var(--deep)">มีร้านที่คล้ายกัน กรุณาโทรถามร้านก่อน</b>' : ''}<br>พนักงานจะได้ค่าคอมลูกค้าใหม่จากร้านนี้`, '', 'อนุมัติ', () => api('approveShop', v, true)); },
  noshop: v => decide('ไม่อนุมัติร้านนี้', esc(chkItem('shops', v).name) + ' จะหายจากรายชื่อของพนักงาน บิลที่ขายไปแล้วยังอยู่', 'เหตุผล', 'ไม่อนุมัติ', w => api('approveShop', v, false, w)),
  okvoid: v => { const x = chkItem('voids', v); decide('อนุมัติยกเลิกบิล', chkText(x) + ' สินค้าจะกลับเข้าสต๊อกรถ', 'ร้านยืนยันว่าอย่างไร', 'ยกเลิกบิล', w => api('voidSale', x.bill, w)); },
  novoid: v => decide('ไม่อนุมัติ', chkText(chkItem('voids', v)), 'เหตุผล', 'ไม่อนุมัติ', w => api('refuseVoid', v, w)),
  money: v => decide('เงินเข้าแล้ว', chkText(chkItem('slips', v)) + '<br>ยืนยันว่าเห็นยอดนี้ในรายการเดินบัญชีแล้ว ไม่ใช่ดูจากสลิปอย่างเดียว', '', 'ยืนยันเงินเข้า', () => api('checkSlip', v, true, '')),
  chqok: v => decide('เช็คผ่านแล้ว', chkText(chkItem('cheques', v)) + '<br>ยืนยันว่าเห็นเงินของเช็คใบนี้ในรายการเดินบัญชีแล้ว', '', 'ยืนยันเช็คผ่าน', () => api('checkCheque', v, true, '')),
  chqbad: v => decide('เช็คเด้ง', chkText(chkItem('cheques', v)) + '<br>บิลจะยังค้างชำระ และพนักงานขายจะเห็นว่าเช็คเด้ง', 'เหตุผลจากธนาคาร', 'บันทึกว่าเช็คเด้ง', w => api('checkCheque', v, false, w)),
  nomoney: v => decide('ไม่พบเงิน', chkText(chkItem('slips', v)), 'หมายเหตุ', 'บันทึกว่าไม่พบเงิน', w => api('checkSlip', v, false, w)),
  count: () => { S.count = { id: uid('N') }; render(); }, nocount: () => { S.count = null; render(); }, damage: damageDialog,
  tax: v => taxDialog(findBill(v)), credits: creditDialog,
  taxdone: v => { const x = chkItem('taxes', v); decide('ออกใบกำกับภาษีแล้ว', `${esc(x.name)} ยอด <b class="num">${money(x.amount)}</b> บาท`, 'เลขที่ใบกำกับภาษี', 'บันทึก', no => api('taxDone', v, no)); },
  clock: clockTap, clockday: async v => { const D = addDays(S.checks.clock.date, +v); if (D > today() || S.busy) return; S.busy = true; try { const c = await api('clockDay', D); if (S.checks) S.checks.clock = c; } catch (e) { toast(e.message); } S.busy = false; if (S.tab === 'check' && me()) render(); },
  tripend: tripEndDialog, tripstart: async () => { if (S.busy) return; S.busy = true; try { S.boot.trips = await api('tripStart'); saveBoot(); toast('เริ่มทริปแล้ว'); render(); } catch (e) { toast(e.message); } S.busy = false; },
  restock: async () => { if (S.busy) return; S.busy = true; render(); try { S.boot.stock = await api('refreshStock'); saveBoot(); toast('อัปเดตสต๊อกแล้ว'); } catch (e) { toast(e.message); } S.busy = false; if (me()) render(); },
  dayat: v => { S.dayAt = v || today(); S.day = null; S.slips = []; S.slipId = null; render(); }, dayretry: () => { S.day = null; S.dayErr = ''; render(); }, addslip: () => { S.slips.push({ amount: '', fee: '' }); render(); }, rmslip: v => { S.slips.splice(v, 1); render(); },
  sync: flush, problems, retry: v => { const [o] = S.bad.splice(v, 1); delete o.error; S.out.push(o); saveOut(); $('dialog').close(); flush(); }, dropbad: v => { S.bad.splice(v, 1); saveOut(); $('dialog').close(); paintNet(); }, logout
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) ACT[el.dataset.act](el.dataset.v, el); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'find') { S.find = t.value; $('#custs').innerHTML = custList(); }
  if (t.dataset.sl) { S.slips[t.dataset.i][t.dataset.sl] = t.value.replace(/,/g, ''); const x = S.slips.reduce((a, y) => ({ d: a.d + (parseFloat(y.amount) || 0), f: a.f + (parseFloat(y.fee) || 0) }), { d: 0, f: 0 }); $('#daysum').innerHTML = daySum(S.day.totals, S.day.sent, x); }
  if (t.form && t.form.id === 'dform') S.dayNote = t.value;
  if (t.dataset.c) S.count[t.dataset.c + (t.dataset.k === '1' ? ':p' : ':c')] = t.value;
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.qty) { const n = parseInt(t.value, 10); if (n > 0 && n <= 100000) S.cart[t.dataset.qty].qty = n; render(); }
  if (t.dataset.sa) S.slips[t.dataset.sa].account = t.value;
  if (t.dataset.shot && t.files[0]) { const i = +t.dataset.shot; try { S.slips[i].photo = await shrink(t.files[0]); render(); } catch (er) { toast(er.message); } }
});
document.addEventListener('submit', e => {
  if (e.target.id === 'cform') { e.preventDefault(); submitCount(e.target); }
  if (e.target.id === 'dform') {
    e.preventDefault(); const f = e.target;
    if (S.slips.some(x => !x.photo)) return void ($('.err', f).textContent = 'กรุณาแนบรูปสลิปทุกใบ');
    if (S.slips.some(x => !(parseFloat(x.amount) > 0))) return void ($('.err', f).textContent = 'กรุณาใส่ยอดฝากของสลิปทุกใบ');
    const A = depositAccounts(), acc = x => x.account || (A.length === 1 ? A[0].id : '');
    if (A.length && S.slips.some(x => !acc(x))) return void ($('.err', f).textContent = 'กรุณาเลือกบัญชีที่ฝากเข้า');
    S.slipId = S.slipId || uid('S');
    run(f, async () => { await flushFirst(); const d = await api('submitDay', { id: S.slipId, date: S.dayAt, note: f.note.value.trim(), slips: S.slips.map(x => ({ amount: +x.amount, fee: +x.fee || 0, photo: x.photo, account: acc(x) })) });
      S.boot.days = S.boot.days.filter(x => x.date !== d.date).concat(d); saveBoot(); S.slips = []; S.slipId = null; S.dayNote = ''; S.day = null; toast('ส่งยอดแล้ว'); render(); $('.main').scrollTop = 0; });
  }
});

/* ---------- sign in ---------- */
async function gotToken(tok) {
  S.token = tok; const h = $('#gmsg'); if (h) h.textContent = 'กำลังเข้าสู่ระบบ';
  try { const b = await api('boot'); useBoot(b, true); S.tab = b.user.admin && !b.user.van ? 'check' : 'sell'; S.last = null; render(); toast('สวัสดี ' + b.user.name); flush(); }
  catch (e) { S.token = null; if ($('#gmsg')) $('#gmsg').textContent = e.message; }
}
function gate(msg) {
  const d = $('dialog'); if (d) d.close();
  S.boot = null;
  $('#app').innerHTML = `<div class="gate"><div><img src="img/logo.png" alt="J&amp;N International Co., Ltd."><h1>ระบบขายหน่วยรถเงินสด</h1><p id="gmsg" role="status">${esc(msg || 'เข้าสู่ระบบด้วยบัญชี Google ที่บริษัทลงทะเบียนไว้')}</p><div id="gbtn"></div></div></div>`;
  if (DEMO) return DEMO.login($('#gbtn'), gotToken);
  const go = () => { google.accounts.id.initialize({ client_id: CFG.CLIENT_ID, callback: r => gotToken(r.credential), auto_select: false, use_fedcm_for_prompt: true }); if ($('#gbtn')) google.accounts.id.renderButton($('#gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'th', width: 300 }); };
  if (window.google && google.accounts) return go();
  const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = go; s.onerror = () => { s.remove(); if ($('#gmsg')) $('#gmsg').textContent = 'ต้องมีอินเทอร์เน็ตเพื่อเข้าสู่ระบบ'; setTimeout(() => { if ($('#gbtn') && navigator.onLine) gate(); }, 8000); }; document.head.append(s);
}

/** Signed in, but no copy on this tablet yet (just switched to or from test mode). */
async function start() {
  S.ses = ses; $('#app').innerHTML = '<p class="empty">กำลังโหลด</p>';
  try { const b = await api('boot'); useBoot(b, true); S.tab = b.user.admin && !b.user.van ? 'check' : 'sell'; render(); flush(); }
  catch (e) { if (e.code === 'GONE' || S.ses !== ses && !S.ses) return; if (TEST) { setTest(null); return; } gate(e.message); }
}
const ses = DEMO ? null : LS.get('ses'), kept = ses && ses.exp > Date.now() && LS.get(K('boot', ses.email));
if (kept) { S.ses = ses; useBoot(kept, true); if (me().admin && !me().van) S.tab = 'check'; render(); flush().then(refresh); } else { if (ses && ses.exp <= Date.now()) { LS.del(K('boot', ses.email)); LS.del('ses'); } if (ses && ses.exp > Date.now()) start(); else gate(); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && me() && S.ses && !DEMO) flush().then(refresh); });
if ('serviceWorker' in navigator && !DEMO && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
})();

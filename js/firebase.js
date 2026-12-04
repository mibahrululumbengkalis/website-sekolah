// Lapisan data & login MI Bahrul Ulum — server sendiri (PHP + MySQL di Hostinger).
// Sengaja meniru API Firebase (Firestore & Auth) yang dulu dipakai, sehingga modul lain tidak perlu diubah.
const API = new URL("../api/index.php", import.meta.url).href;
// Alamat lama (GitHub Pages) dialihkan ke domain resmi
if (/\.github\.io$/.test(location.hostname)) location.replace("https://mibahrululum.id/" + location.pathname.replace(/^\/website-sekolah\/?/, "") + location.search + location.hash);

export const configured = true;
export const db = { type: "db" };
export const auth = { currentUser: null };

// ---------- Nilai khusus ----------
export class Timestamp {
  constructor(seconds, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
  static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), Math.round((ms % 1000) * 1e6)); }
  static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
  static now() { return Timestamp.fromMillis(Date.now()); }
  toMillis() { return this.seconds * 1000 + Math.round(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o) { return o instanceof Timestamp && o.toMillis() === this.toMillis(); }
  valueOf() { return String(this.toMillis()).padStart(16, "0"); }
  toJSON() { return { __ts: this.toMillis() }; }
}
class ServerTime { toJSON() { return { __sv: "ts" }; } }
export const serverTimestamp = () => new ServerTime();

const revive = v => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === "object") {
    const k = Object.keys(v);
    if (k.length === 1 && k[0] === "__ts" && typeof v.__ts === "number") return Timestamp.fromMillis(v.__ts);
    const o = {};
    for (const x of k) o[x] = revive(v[x]);
    return o;
  }
  return v;
};

// Date disimpan sebagai Timestamp (sama seperti perilaku Firestore)
function replacer(key, value) { const o = this[key]; return o instanceof Date ? { __ts: o.getTime() } : value; }

// ---------- Panggilan API ----------
function apiError(code, message) { const e = new Error(message || code); e.code = code; return e; }
async function call(op, body = {}) {
  let r;
  try {
    r = await fetch(API, { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-MIBU": "1" }, body: JSON.stringify({ op, ...body }, replacer) });
  } catch { throw apiError("unavailable", "Tidak dapat terhubung ke server. Periksa koneksi internet."); }
  let j = null;
  try { j = await r.json(); } catch { /* bukan JSON */ }
  if (!j) throw apiError("unavailable", "Server tidak merespons dengan benar.");
  if (!j.ok) {
    if (j.code === "unauthenticated" && auth.currentUser) setUser(null);
    throw apiError(j.code || "unknown", j.message);
  }
  return j;
}

// ---------- Referensi ----------
class CollectionReference {
  constructor(name) { this.type = "collection"; this.id = name; this.path = name; this._q = { col: name, where: [], orderBy: [], limit: null }; }
}
class DocumentReference {
  constructor(col, id) { this.type = "document"; this.id = id; this.path = col + "/" + id; this.parent = new CollectionReference(col); this._col = col; }
}
class Query { constructor(q) { this.type = "query"; this._q = q; } }

const autoId = () => {
  const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const b = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(b, x => c[x % c.length]).join("");
};

export function collection(_db, ...path) {
  if (path.length !== 1) throw apiError("invalid-argument", "Subkoleksi tidak didukung");
  return new CollectionReference(path[0]);
}
export function doc(a, ...path) {
  if (a instanceof CollectionReference) return new DocumentReference(a.id, path.length ? path[0] : autoId());
  if (path.length !== 2) throw apiError("invalid-argument", "Rujukan dokumen harus koleksi/ID");
  return new DocumentReference(path[0], String(path[1]));
}
export const where = (field, op, value) => ({ kind: "where", v: [field, op, value] });
export const orderBy = (field, dir = "asc") => ({ kind: "orderBy", v: [field, dir] });
export const limit = n => ({ kind: "limit", v: n });
export function query(base, ...cons) {
  const q = { ...base._q, where: [...base._q.where], orderBy: [...base._q.orderBy] };
  for (const c of cons) {
    if (c.kind === "where") q.where.push(c.v);
    else if (c.kind === "orderBy") q.orderBy.push(c.v);
    else if (c.kind === "limit") q.limit = c.v;
  }
  return new Query(q);
}

// ---------- Snapshot ----------
const getField = (data, path) => path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), data);
class DocumentSnapshot {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._d = data; this.metadata = { fromCache: false, hasPendingWrites: false }; }
  exists() { return this._d !== null && this._d !== undefined; }
  data() { return this._d === null || this._d === undefined ? undefined : revive(this._d); }
  get(field) { return this.exists() ? revive(getField(this._d, field)) : undefined; }
}
class QuerySnapshot {
  constructor(docs, q) { this.docs = docs; this.size = docs.length; this.empty = docs.length === 0; this.query = q; }
  forEach(fn, thisArg) { this.docs.forEach(fn, thisArg); }
}

// ---------- Baca ----------
export async function getDoc(ref) {
  const j = await call("db.get", { col: ref._col, id: ref.id });
  return new DocumentSnapshot(ref, j.exists ? j.data : null);
}
export async function getDocs(q) {
  const s = q._q;
  const j = await call("db.query", { col: s.col, where: s.where, orderBy: s.orderBy, limit: s.limit });
  return new QuerySnapshot(j.docs.map(d => new DocumentSnapshot(new DocumentReference(s.col, d.id), d.data)), q);
}
export async function getCountFromServer(q) {
  const s = q._q;
  const j = await call("db.query", { col: s.col, where: s.where, orderBy: s.orderBy, limit: s.limit, count: true });
  return { data: () => ({ count: j.count }) };
}

/** Ambil seluruh dokumen sebuah koleksi sebagai array [{id, ...data}] */
export async function listCol(name) {
  const snap = await getDocs(collection(db, name));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
/** Ambil n dokumen teratas berdasarkan field (menurun). Dokumen tanpa field tsb tidak ikut. */
export async function listTop(name, field, n = 20) {
  const snap = await getDocs(query(collection(db, name), orderBy(field, "desc"), limit(n)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ---------- Tulis ----------
const plain = data => { if (!data || typeof data !== "object" || Array.isArray(data)) throw apiError("invalid-argument", "Data harus berupa objek"); return data; };
const MAX_BODY = 6 * 1024 * 1024;
async function commitWrites(writes) {
  if (!writes.length) return;
  // Batch besar (mis. pemulihan cadangan berisi foto) dipecah agar tidak melebihi batas unggah server.
  const parts = []; let cur = [], size = 0;
  for (const w of writes) {
    const n = JSON.stringify(w).length;
    if (cur.length && size + n > MAX_BODY) { parts.push(cur); cur = []; size = 0; }
    cur.push(w); size += n;
  }
  parts.push(cur);
  for (const p of parts) await call("db.commit", { writes: p });
}
export const setDoc = (ref, data, opts = {}) => commitWrites([{ t: "set", col: ref._col, id: ref.id, data: plain(data), merge: !!(opts && opts.merge) }]);
export const updateDoc = (ref, data) => commitWrites([{ t: "update", col: ref._col, id: ref.id, data: plain(data) }]);
export const deleteDoc = ref => commitWrites([{ t: "delete", col: ref._col, id: ref.id }]);
export async function addDoc(colRef, data) { const ref = doc(colRef); await setDoc(ref, data); return ref; }
export function writeBatch() {
  const w = [];
  const b = {
    set(ref, data, opts = {}) { w.push({ t: "set", col: ref._col, id: ref.id, data: plain(data), merge: !!(opts && opts.merge) }); return b; },
    update(ref, data) { w.push({ t: "update", col: ref._col, id: ref.id, data: plain(data) }); return b; },
    delete(ref) { w.push({ t: "delete", col: ref._col, id: ref.id }); return b; },
    commit: () => commitWrites(w)
  };
  return b;
}

// ---------- Login ----------
const listeners = new Set();
let ready = null;
const mkUser = u => u ? { uid: u.uid, email: u.email, emailVerified: true, getIdToken: async () => "" } : null;
function setUser(u) {
  auth.currentUser = mkUser(u);
  for (const fn of listeners) { try { fn(auth.currentUser); } catch (e) { console.error(e); } }
}
function loadMe() {
  if (!ready) ready = call("auth.me").then(j => {
    if (j.user && j.user.mustChange) return forceChange().then(u => { auth.currentUser = mkUser(u); }).catch(() => { auth.currentUser = null; });
    auth.currentUser = mkUser(j.user);
  }).catch(() => { auth.currentUser = null; });
  return ready;
}
export function onAuthStateChanged(_auth, fn) {
  listeners.add(fn);
  loadMe().then(() => { if (listeners.has(fn)) fn(auth.currentUser); });
  return () => listeners.delete(fn);
}
export async function signInWithEmailAndPassword(_auth, email, password) {
  const j = await call("auth.login", { email, password });
  let u = j.user;
  if (u.mustChange) u = await forceChange();
  ready = Promise.resolve();
  setUser(u);
  return { user: auth.currentUser };
}
export async function signOut() {
  try { await call("auth.logout"); } finally { ready = Promise.resolve(); setUser(null); }
}
/** Tanpa email: admin/operator membuat kata sandi sementara untuk akun lain dan menampilkannya di layar. */
export async function sendPasswordResetEmail(_auth, email) {
  if (!auth.currentUser) throw apiError("auth/operation-not-allowed", "Hubungi admin atau operator madrasah untuk mengatur ulang kata sandi.");
  const j = await call("auth.reset", { email });
  await showTemp(email, j.tempPassword);
}
/** Buat akun login baru (dipakai admin/operator) — sesi admin tetap. */
export async function createStaffAccount(email, password) {
  return (await call("auth.create", { email, password })).uid;
}
/** Ganti kata sandi sendiri */
export async function changePassword(oldPassword, newPassword) {
  const j = await call("auth.change", { oldPassword, newPassword });
  return j.user;
}

// ---------- Dialog bawaan (tidak bergantung CSS halaman) ----------
function dialog(html) {
  const wrap = document.createElement("div");
  wrap.setAttribute("style", "position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit");
  wrap.innerHTML = `<div role="dialog" aria-modal="true" style="background:#fff;color:#0f172a;border-radius:14px;max-width:420px;width:100%;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,.25)">${html}</div>`;
  document.body.appendChild(wrap);
  return wrap;
}
const inputCss = "width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;margin-top:4px";
const btnCss = "padding:10px 16px;border:0;border-radius:8px;background:#1b4398;color:#fff;font:inherit;font-weight:600;cursor:pointer";
const escH = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function forceChange() {
  return new Promise(resolve => {
    const w = dialog(`<h3 style="margin:0 0 6px">Buat kata sandi baru</h3>
      <p style="margin:0 0 14px;color:#475569;font-size:14px">Anda masuk dengan kata sandi sementara. Buat kata sandi baru (minimal 8 karakter) sebelum melanjutkan.</p>
      <form id="mibu-cp"><label style="display:block;font-size:14px">Kata sandi baru<input type="password" name="a" minlength="8" required autocomplete="new-password" style="${inputCss}"></label>
      <label style="display:block;font-size:14px;margin-top:10px">Ulangi kata sandi baru<input type="password" name="b" minlength="8" required autocomplete="new-password" style="${inputCss}"></label>
      <div id="mibu-cp-msg" style="color:#b91c1c;font-size:13px;min-height:18px;margin-top:8px"></div>
      <button type="submit" style="${btnCss};width:100%">Simpan &amp; lanjutkan</button></form>`);
    const f = w.querySelector("#mibu-cp"), msg = w.querySelector("#mibu-cp-msg");
    f.a.focus();
    f.addEventListener("submit", async e => {
      e.preventDefault(); msg.textContent = "";
      if (f.a.value !== f.b.value) { msg.textContent = "Kedua kata sandi tidak sama."; return; }
      const btn = f.querySelector("button"); btn.disabled = true;
      try { const u = await changePassword(null, f.a.value); w.remove(); resolve(u); }
      catch (err) { msg.textContent = err.message || "Gagal menyimpan."; btn.disabled = false; }
    });
  });
}

function showTemp(email, pw) {
  return new Promise(resolve => {
    const w = dialog(`<h3 style="margin:0 0 6px">Kata sandi sementara</h3>
      <p style="margin:0 0 10px;color:#475569;font-size:14px">Untuk <b>${escH(email)}</b>. Sampaikan langsung kepada pemilik akun. Kata sandi ini hanya tampil sekali dan wajib diganti saat pertama masuk.</p>
      <div style="display:flex;gap:8px;align-items:center"><code id="mibu-tp" style="flex:1;font-size:20px;letter-spacing:1px;background:#f1f5f9;padding:10px 12px;border-radius:8px;user-select:all">${escH(pw)}</code>
      <button type="button" id="mibu-cp-copy" style="${btnCss};background:#0f6b4f">Salin</button></div>
      <button type="button" id="mibu-tp-ok" style="${btnCss};width:100%;margin-top:14px">Selesai</button>`);
    w.querySelector("#mibu-cp-copy").onclick = async e => { try { await navigator.clipboard.writeText(pw); e.target.textContent = "Tersalin"; } catch { /* salin manual */ } };
    w.querySelector("#mibu-tp-ok").onclick = () => { w.remove(); resolve(); };
  });
}

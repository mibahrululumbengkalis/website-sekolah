// Wizard impor CSV/XLSX: pilih berkas → pemetaan kolom → pratinjau & validasi (termasuk duplikat) → impor.
// Aman dijalankan ulang: baris yang sudah ada (kunci duplikat sama) dilewati atau diperbarui, tidak digandakan.
import { db, collection, doc, writeBatch, serverTimestamp } from "./firebase.js";
import { esc, toast } from "./util.js";

const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

export function parseCsv(text) {
  const rows = []; let row = [], cur = "", q = false;
  text = text.replace(/^﻿/, "");
  const first = text.split("\n")[0] || "";
  const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ((first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? "\t" : ",");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (c !== "\r") cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ""));
}

const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Baca berkas → { sheets: [{name, rows:[[...]]}] }. XLSX dimuat (lazy) dari CDN SheetJS. */
export async function bacaBerkas(file) {
  const nm = file.name.toLowerCase();
  if (/\.(xlsx|xlsm|xls)$/.test(nm)) {
    let X;
    try { X = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs"); }
    catch { X = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm"); }
    X = X.default && X.default.read ? X.default : X;
    const wb = X.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    return { sheets: wb.SheetNames.map(name => ({ name, rows: X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: "" })
      .map(r => r.map(v => v instanceof Date ? isoDate(new Date(v.getTime() + 12 * 3600e3)) : (typeof v === "number" ? String(v) : String(v ?? "").trim())))
      .filter(r => r.some(x => x !== "")) })) };
  }
  return { sheets: [{ name: "CSV", rows: parseCsv(await file.text()) }] };
}

/** Normalisasi nilai per tipe. Mengembalikan {v, err}. */
export function normVal(type, raw) {
  const s = String(raw ?? "").trim();
  if (type === "date") {
    if (!s) return { v: "" };
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); let y, mo, d;
    if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
    else if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/))) [d, mo, y] = [+m[1], +m[2], +m[3]];
    else if (/^\d{5}$/.test(s)) { const dt = new Date(Date.UTC(1899, 11, 30) + (+s) * 864e5); [y, mo, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()]; }
    else return { v: "", err: "tanggal tidak dikenali" };
    const t = new Date(y, mo - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return { v: "", err: "tanggal tidak valid" };
    return { v: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
  }
  if (type === "jk") {
    if (!s) return { v: "" };
    if (/^(p|perempuan|wanita|f)/i.test(s)) return { v: "Perempuan" };
    if (/^(l|laki|pria|m)/i.test(s)) return { v: "Laki-laki" };
    return { v: "", err: "jenis kelamin tidak dikenali" };
  }
  if (type === "email") { if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { v: s, err: "email tidak valid" }; return { v: s }; }
  return { v: s };
}

/**
 * opts: { modal, title, fields:[{k,l,req,alias:[],type}], existing: Map(key→docId), keys:(rec)=>[keys], extra:(rec)=>{err?,warn?},
 *         collectionName, defaults:()=>({}), templateRows, downloadCsv, onDone }
 */
export function openImpor(opts) {
  const { modal, title, fields } = opts;
  const m = modal(`<h3>${esc(title)}</h3>
    <p class="muted small">Berkas <b>CSV atau XLSX</b> (baris pertama = judul kolom). Langkah: pilih berkas → cek pemetaan kolom → pratinjau → impor. Baris yang sudah ada (NISN/NIP/nama+tgl lahir sama) tidak digandakan.</p>
    <p><button class="btn btn-ghost btn-sm" id="tpl" type="button">Unduh templat CSV</button></p>
    <label class="f">Berkas<input type="file" id="cf" accept=".csv,.xlsx,.xls,.xlsm,text/csv"></label>
    <div id="sh"></div><div id="map"></div><div id="prev" class="muted small" style="margin-top:10px"></div>
    <div class="btns"><button type="button" class="btn btn-ghost" data-x>Tutup</button><button class="btn" id="go" disabled>Impor</button></div>`);
  m.querySelector("[data-x]").onclick = () => m.remove();
  m.querySelector("#tpl").onclick = () => opts.downloadCsv(`templat-${opts.collectionName}.csv`, opts.templateRows);
  let sheets = [], rows = [], head = [], colOf = {}, result = null;

  const autoMap = () => {
    colOf = {}; const hn = head.map(norm);
    fields.forEach(f => { const al = [norm(f.k), norm(f.l), ...(f.alias || []).map(norm)]; const i = hn.findIndex(h => al.includes(h)); colOf[f.k] = i; });
  };
  const drawMap = () => {
    m.querySelector("#map").innerHTML = `<h4 style="margin:14px 0 6px">Pemetaan kolom</h4><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 12px">${fields.map(f => `<label class="f" style="margin:0">${esc(f.l)}${f.req ? ' <span class="req">*</span>' : ""}<select data-f="${f.k}" style="margin:0"><option value="-1">— tidak diimpor —</option>${head.map((h, i) => `<option value="${i}" ${colOf[f.k] === i ? "selected" : ""}>${esc(h || "(kolom " + (i + 1) + ")")}</option>`).join("")}</select></label>`).join("")}</div>`;
    m.querySelectorAll("[data-f]").forEach(s => s.onchange = () => { colOf[s.dataset.f] = +s.value; drawPrev(); });
  };
  const drawPrev = () => {
    const miss = fields.filter(f => f.req && !(colOf[f.k] >= 0)).map(f => f.l);
    if (miss.length) { m.querySelector("#prev").innerHTML = `<b style="color:var(--red)">Kolom wajib belum dipetakan: ${esc(miss.join(", "))}.</b>`; m.querySelector("#go").disabled = true; result = null; return; }
    const seen = new Map(); const out = [];
    rows.forEach((r, i) => {
      const rec = {}; const errs = [], warns = [];
      fields.forEach(f => { const raw = colOf[f.k] >= 0 ? r[colOf[f.k]] : ""; const n = normVal(f.type, raw); rec[f.k] = n.v; if (n.err) errs.push(`${f.l}: ${n.err}`); if (f.req && !n.v) errs.push(`${f.l} kosong`); });
      const x = opts.extra ? opts.extra(rec) : {}; if (x.err) errs.push(x.err); if (x.warn) warns.push(x.warn);
      let status = "baru", existingId = null;
      if (errs.length) status = "error";
      else {
        const ks = opts.keys(rec);
        const hit = ks.find(k => opts.existing.has(k));
        if (hit) { status = "ada"; existingId = opts.existing.get(hit); }
        else if (ks.some(k => seen.has(k))) status = "ganda";
        ks.forEach(k => { if (!seen.has(k)) seen.set(k, i); });
      }
      out.push({ no: i + 2, rec, status, errs, warns, existingId });
    });
    result = out;
    const c = s => out.filter(o => o.status === s).length;
    const badge = o => o.status === "baru" ? `<span class="pill diterima">Baru</span>${o.warns.length ? ` <span class="muted small">⚠ ${esc(o.warns.join("; "))}</span>` : ""}` : o.status === "ada" ? `<span class="pill baru">Sudah ada</span>` : o.status === "ganda" ? `<span class="pill baru">Ganda di berkas</span>` : `<span class="pill" style="background:#fde8e8;color:#b42318">Error</span> <span class="small">${esc(o.errs.join("; "))}</span>`;
    const show = [...out.filter(o => o.status === "error"), ...out.filter(o => o.status !== "error")].slice(0, 15);
    m.querySelector("#prev").innerHTML = `<p><b>${rows.length}</b> baris · <b>${c("baru")}</b> baru · <b>${c("ada")}</b> sudah ada · <b>${c("ganda")}</b> ganda di berkas · <b style="color:var(--red)">${c("error")}</b> error (tidak diimpor)</p>
      <label class="f" style="margin:0 0 8px">Baris yang sudah ada<select id="dup" style="margin:0;width:auto"><option value="lewati">Lewati (tidak diubah)</option><option value="perbarui">Perbarui dengan isi berkas (kolom kosong tidak menimpa)</option></select></label>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Baris</th>${fields.slice(0, 4).map(f => `<th>${esc(f.l)}</th>`).join("")}<th>Status</th></tr></thead><tbody>${show.map(o => `<tr><td>${o.no}</td>${fields.slice(0, 4).map(f => `<td>${esc(o.rec[f.k])}</td>`).join("")}<td>${badge(o)}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted small">Pratinjau memuat maksimal 15 baris (yang error ditampilkan dulu).</p>`;
    m.querySelector("#go").disabled = !(c("baru") || c("ada"));
  };
  const pickSheet = i => {
    rows = sheets[i].rows.slice(); head = (rows.shift() || []).map(x => String(x).trim()); autoMap(); drawMap(); drawPrev();
  };
  m.querySelector("#cf").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      m.querySelector("#prev").textContent = "Membaca berkas…";
      sheets = (await bacaBerkas(f)).sheets.filter(s => s.rows.length > 1);
      if (!sheets.length) { m.querySelector("#prev").textContent = "Berkas kosong atau tidak memuat data."; return; }
      m.querySelector("#sh").innerHTML = sheets.length > 1 ? `<label class="f">Lembar<select id="shs">${sheets.map((s, i) => `<option value="${i}">${esc(s.name)} (${s.rows.length - 1} baris)</option>`).join("")}</select></label>` : "";
      const ss = m.querySelector("#shs"); if (ss) ss.onchange = () => pickSheet(+ss.value);
      pickSheet(0);
    } catch { m.querySelector("#prev").innerHTML = `<b style="color:var(--red)">Berkas tidak dapat dibaca. Untuk XLSX pastikan koneksi internet aktif, atau simpan sebagai CSV.</b>`; }
  };
  let busy = false;
  m.querySelector("#go").onclick = async ev => {
    if (busy || !result) return; busy = true; ev.target.disabled = true;
    try {
      const mk = o => opts.finish ? opts.finish(o.rec) : o.rec;
      const upd = m.querySelector("#dup").value === "perbarui";
      const baru = result.filter(o => o.status === "baru");
      const ubah = upd ? result.filter(o => o.status === "ada") : [];
      for (const part of chunk(baru, 200)) {
        const b = writeBatch(db);
        part.forEach(o => b.set(doc(collection(db, opts.collectionName)), { ...(opts.defaults ? opts.defaults() : {}), ...mk(o), createdAt: serverTimestamp() }));
        await b.commit();
      }
      for (const part of chunk(ubah, 200)) {
        const b = writeBatch(db);
        part.forEach(o => { const d = {}; Object.entries(mk(o)).forEach(([k, v]) => { if (v !== "" && v !== undefined) d[k] = v; }); b.set(doc(db, opts.collectionName, o.existingId), { ...d, updatedAt: serverTimestamp() }, { merge: true }); });
        await b.commit();
      }
      m.remove(); toast(`Impor selesai: ${baru.length} baru${upd ? `, ${ubah.length} diperbarui` : ""}`); if (opts.onDone) opts.onDone();
    } catch (err) { console.error("[err]", err && (err.code || err.name)); toast("Impor gagal. Tidak ada data yang hilang; coba lagi.", "err"); busy = false; ev.target.disabled = false; }
  };
}

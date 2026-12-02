// Presensi siswa harian — modul bersama (panel admin + portal guru).
// Model data: satu dokumen per siswa per hari, ID = "<tanggal>_<siswaId>" (kunci unik).
// Alur: draf → dikirim → dikonfirmasi. Orang tua hanya membaca yang dikonfirmasi.
// Koreksi data terkonfirmasi wajib beralasan dan dicatat di presensi_log (waktu server + pengguna).
import { db, auth, collection, doc, getDocs, query, where, serverTimestamp, writeBatch } from "./firebase.js";
import { esc, toast, fmtDate } from "./util.js";

export const ST = [["H", "Hadir"], ["S", "Sakit"], ["I", "Izin"], ["A", "Alpa"]];
export const ALUR = { draf: "Draf", dikirim: "Dikirim", dikonfirmasi: "Dikonfirmasi" };
export const pid = (tgl, sid) => `${tgl}_${sid}`;
const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
const uid = () => (auth && auth.currentUser && auth.currentUser.uid) || "";

/** Muat presensi satu rombel pada satu tanggal → Map(siswaId → rekaman). Dokumen format lama (berisi `data`) diabaikan. */
export async function loadDay(rid, tgl) {
  const s = await getDocs(query(collection(db, "presensi_siswa"), where("rombelId", "==", rid), where("tanggal", "==", tgl)));
  const m = new Map();
  s.docs.forEach(d => { const x = d.data(); if (x.siswaId && x.kehadiran) m.set(x.siswaId, { id: d.id, ...x }); });
  return m;
}

/** Rekaman satu rombel dalam rentang tanggal (untuk rekap & rapor). */
export async function loadRange(rid, a, b) {
  const s = await getDocs(query(collection(db, "presensi_siswa"), where("rombelId", "==", rid)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.siswaId && x.kehadiran && x.tanggal >= a && x.tanggal <= b);
}

/**
 * Simpan satu hari untuk satu rombel.
 * aksi: "draf" | "kirim" | "konfirmasi". Idempoten: ID dokumen deterministik, baris yang tidak berubah tidak ditulis.
 */
export async function saveDay({ rid, tgl, sl, picks, cats, recs, aksi, alasan, canConfirm }) {
  const me = uid(); if (!me) throw new Error("Sesi berakhir. Masuk kembali.");
  const jobs = []; // {ref, data, log?}
  let belum = 0;
  for (const s of sl) {
    const old = recs.get(s.id); const pick = picks[s.id] || (old && old.kehadiran) || "";
    const cat = String(cats[s.id] || "").trim().slice(0, 120);
    if (!pick) { belum++; continue; }
    const ref = doc(db, "presensi_siswa", pid(tgl, s.id));
    if (!old) {
      jobs.push({ ref, data: { siswaId: s.id, tanggal: tgl, rombelId: rid, kehadiran: pick, catatan: cat, alur: aksi === "draf" ? "draf" : "dikirim", koreksiN: 0, dicatatOleh: me, updatedAt: serverTimestamp() } });
      continue;
    }
    const base = { siswaId: s.id, tanggal: tgl, rombelId: old.rombelId, kehadiran: pick, catatan: cat, alur: old.alur || "draf", koreksiN: old.koreksiN || 0, dicatatOleh: me, updatedAt: serverTimestamp() };
    if (old.dikonfirmasiOleh) { base.dikonfirmasiOleh = old.dikonfirmasiOleh; base.dikonfirmasiAt = old.dikonfirmasiAt; }
    if (old.alur === "dikonfirmasi") {
      if (pick !== old.kehadiran) {
        if (!alasan || alasan.trim().length < 3) throw new Error("Alasan koreksi wajib diisi (minimal 3 karakter) untuk data yang sudah dikonfirmasi.");
        base.koreksiN = (old.koreksiN || 0) + 1;
        const lref = doc(db, "presensi_log", `${pid(tgl, s.id)}_${base.koreksiN}`);
        jobs.push({ ref, data: base, log: { ref: lref, data: { siswaId: s.id, tanggal: tgl, rombelId: old.rombelId, dari: old.kehadiran, ke: pick, alasan: alasan.trim().slice(0, 200), oleh: me, waktu: serverTimestamp() } } });
      } else if (cat !== (old.catatan || "")) jobs.push({ ref, data: base });
      continue;
    }
    if (aksi === "kirim" && old.alur === "draf") base.alur = "dikirim";
    if (aksi === "konfirmasi") {
      if (!canConfirm) throw new Error("Hanya admin/operator yang dapat mengonfirmasi.");
      base.alur = "dikonfirmasi"; base.dikonfirmasiOleh = me; base.dikonfirmasiAt = serverTimestamp();
    }
    if (base.kehadiran !== old.kehadiran || base.catatan !== (old.catatan || "") || base.alur !== old.alur) jobs.push({ ref, data: base });
  }
  if (aksi !== "draf" && belum) throw new Error(`${belum} siswa masih “Belum diisi”. Lengkapi dulu sebelum ${aksi === "kirim" ? "mengirim" : "mengonfirmasi"}.`);
  if (aksi === "konfirmasi") {
    const draf = sl.filter(s => { const o = recs.get(s.id); return !o || o.alur === "draf"; }).length;
    if (draf) throw new Error(`${draf} siswa masih Draf/belum dikirim. Konfirmasi hanya untuk data berstatus Dikirim.`);
  }
  // Batch: baris biasa 200/batch; baris berlog dibatasi 6/batch (batas akses dokumen aturan keamanan).
  const plain = jobs.filter(j => !j.log), logged = jobs.filter(j => j.log);
  for (const part of chunk(plain, 200)) { const b = writeBatch(db); part.forEach(j => b.set(j.ref, j.data)); await b.commit(); }
  for (const part of chunk(logged, 6)) { const b = writeBatch(db); part.forEach(j => { b.set(j.log.ref, j.log.data); b.set(j.ref, j.data); }); await b.commit(); }
  return jobs.length;
}

/** Ringkasan hitung per status alur. */
export function ringkas(sl, recs) {
  const o = { draf: 0, dikirim: 0, dikonfirmasi: 0, belum: 0 };
  sl.forEach(s => { const r = recs.get(s.id); if (!r) o.belum++; else o[r.alur || "draf"]++; });
  return o;
}

let lastMsg = null;
const dlg = (html, okLabel) => new Promise(res => {
  const o = document.createElement("div"); o.className = "ps-ovl";
  o.innerHTML = `<div class="ps-dlg" role="dialog" aria-modal="true">${html}<div class="btns"><button class="btn btn-ghost" data-n type="button">Batal</button><button class="btn" data-y type="button">${esc(okLabel)}</button></div></div>`;
  const done = v => { o.remove(); res(v); };
  o.onclick = e => { if (e.target === o) done(false); };
  o.querySelector("[data-n]").onclick = () => done(false); o.querySelector("[data-y]").onclick = () => done(true);
  document.body.appendChild(o); o.querySelector("[data-y]").focus();
});

/** Render formulir presensi harian (kartu per siswa, nyaman di ponsel) ke `out`. */
export function renderDay(out, { rid, rn, tgl, sl, recs, canConfirm, reload, errText }) {
  const r0 = ringkas(sl, recs);
  const anyConf = sl.some(s => (recs.get(s.id) || {}).alur === "dikonfirmasi");
  const chip = a => a ? `<span class="pill ${a === "dikonfirmasi" ? "diterima" : "baru"}">${ALUR[a]}</span>` : `<span class="muted small">Belum diisi</span>`;
  const msg = lastMsg; lastMsg = null;
  out.innerHTML = `<div class="ps-sum"><div class="ps-cnt"><span class="hl" id="c-done"></span><span id="c-miss"></span>${ST.map(([k, l]) => `<span id="c-${k}"></span>`).join("")}</div><div class="ps-bar"><i id="c-bar" style="width:0"></i></div>
    <div class="muted small">${esc(rn)} · ${esc(fmtDate(tgl))} · tersimpan: Draf ${r0.draf} · Dikirim ${r0.dikirim} · Dikonfirmasi ${r0.dikonfirmasi}. Orang tua hanya melihat yang Dikonfirmasi.</div></div>
    ${msg ? `<div class="ps-msg ${msg.ok ? "ok" : "err"}" role="status">${esc(msg.text)}</div>` : ""}<div id="ps-inline"></div>
    ${sl.length ? `<div class="ps-tools"><input type="search" id="ps-q" placeholder="Cari nama siswa…" autocomplete="off"><select id="ps-f" aria-label="Filter"><option value="">Semua siswa</option><option value="-">Belum diisi</option>${ST.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select><button class="btn btn-ghost" data-a="allh" type="button">Tandai semua hadir</button></div>
    <div class="ps-list" id="ps-list">${sl.map(s => { const o = recs.get(s.id) || {}; return `<div class="ps-row" data-sid="${esc(s.id)}" data-nm="${esc(String(s.nama).toLowerCase())}"><div class="ps-top"><span class="ps-nm">${esc(s.nama)}</span>${chip(o.alur)}</div>
      <div class="ps-seg" role="radiogroup" aria-label="Status ${esc(s.nama)}">${ST.map(([k, l]) => `<label title="${l}"><input type="radio" name="st_${esc(s.id)}" value="${k}" ${o.kehadiran === k ? "checked" : ""}><span class="k-${k}">${l}</span></label>`).join("")}</div>
      ${o.catatan ? "" : `<button type="button" class="ps-note-t" data-nt>＋ Catatan</button>`}<div class="ps-note" ${o.catatan ? "" : "hidden"}><input type="text" name="ct_${esc(s.id)}" value="${esc(o.catatan || "")}" maxlength="120" placeholder="Catatan (opsional)"></div></div>`; }).join("")}</div>
    <p class="muted small" id="ps-empty" hidden>Tidak ada siswa yang cocok.</p>
    ${anyConf ? `<label class="f" style="margin-top:12px">Alasan koreksi (wajib bila mengubah status yang sudah Dikonfirmasi)<input type="text" id="alasan" maxlength="200" placeholder="mis. salah input, orang tua melapor sakit"></label>` : ""}
    <div class="ps-act"><button class="btn btn-ghost" data-a="draf" type="button">Simpan draf</button><button class="btn" data-a="kirim" type="button">Kirim presensi</button>${canConfirm ? `<button class="btn" data-a="konfirmasi" type="button">Konfirmasi ke orang tua</button>` : ""}</div>` : `<div class="empty">Belum ada siswa aktif di rombel ini.</div>`}`;
  if (!sl.length) return;
  const rowEl = id => out.querySelector(`.ps-row[data-sid="${CSS.escape(id)}"]`);
  const collect = () => {
    const picks = {}, cats = {};
    sl.forEach(s => { const c = out.querySelector(`input[name="st_${CSS.escape(s.id)}"]:checked`); if (c) picks[s.id] = c.value; cats[s.id] = (out.querySelector(`input[name="ct_${CSS.escape(s.id)}"]`) || {}).value || ""; });
    return { picks, cats };
  };
  const hitung = () => {
    const { picks } = collect(); const n = { H: 0, S: 0, I: 0, A: 0 }; let done = 0;
    sl.forEach(s => { const k = picks[s.id]; const el = rowEl(s.id); if (k) { n[k]++; done++; } el.classList.toggle("done", !!k); el.classList.toggle("miss", !k); });
    out.querySelector("#c-done").textContent = `Sudah diisi ${done}/${sl.length}`; out.querySelector("#c-miss").textContent = `Belum ${sl.length - done}`;
    ST.forEach(([k, l]) => out.querySelector("#c-" + k).textContent = `${l} ${n[k]}`);
    out.querySelector("#c-bar").style.width = (sl.length ? Math.round(done / sl.length * 100) : 0) + "%";
    return { n, done, belum: sl.length - done };
  };
  const filt = () => {
    const q = out.querySelector("#ps-q").value.trim().toLowerCase(), f = out.querySelector("#ps-f").value; const { picks } = collect(); let shown = 0;
    sl.forEach(s => { const el = rowEl(s.id); const ok = (!q || el.dataset.nm.includes(q)) && (!f || (f === "-" ? !picks[s.id] : picks[s.id] === f)); el.hidden = !ok; if (ok) shown++; });
    out.querySelector("#ps-empty").hidden = shown > 0;
  };
  hitung();
  out.onchange = e => { if (e.target.matches(".ps-seg input")) { hitung(); if (out.querySelector("#ps-f").value) filt(); } };
  out.querySelector("#ps-q").oninput = filt; out.querySelector("#ps-f").onchange = filt;
  out.querySelectorAll("[data-nt]").forEach(b => b.onclick = () => { const w = b.nextElementSibling; w.hidden = false; b.hidden = true; w.querySelector("input").focus(); });
  const banner = (ok, text) => { out.querySelector("#ps-inline").innerHTML = `<div class="ps-msg ${ok ? "ok" : "err"}" role="alert">${esc(text)}</div>`; out.scrollIntoView({ block: "start", behavior: "smooth" }); };
  let busy = false;
  const setBusy = v => { busy = v; out.querySelectorAll("[data-a]").forEach(x => x.disabled = v); };
  out.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
    const a = b.dataset.a;
    if (a === "allh") {
      let n = 0; sl.forEach(s => { if (!out.querySelector(`input[name="st_${CSS.escape(s.id)}"]:checked`)) { const x = out.querySelector(`input[name="st_${CSS.escape(s.id)}"][value=H]`); if (x) { x.checked = true; n++; } } });
      hitung(); filt(); toast(n ? `${n} siswa ditandai Hadir — ubah per siswa bila ada yang tidak hadir` : "Semua siswa sudah terisi"); return;
    }
    if (busy) return;
    const c = hitung();
    if (a !== "draf" && c.belum) { out.querySelector("#ps-f").value = "-"; filt(); banner(false, `${c.belum} siswa masih “Belum diisi”. Lengkapi dulu sebelum ${a === "kirim" ? "mengirim" : "mengonfirmasi"}.`); return; }
    if (a !== "draf") {
      const ok = await dlg(`<h3>${a === "kirim" ? "Kirim presensi?" : "Konfirmasi ke orang tua?"}</h3><p style="margin:0 0 6px"><b>${esc(rn)}</b> · ${esc(fmtDate(tgl))}</p><p style="margin:0">Hadir <b>${c.n.H}</b> · Sakit <b>${c.n.S}</b> · Izin <b>${c.n.I}</b> · Alpa <b>${c.n.A}</b> · Belum diisi <b>${c.belum}</b></p><p class="muted small">${a === "kirim" ? "Setelah dikirim, data menunggu konfirmasi admin/operator." : "Setelah dikonfirmasi, data tampil kepada orang tua; perubahan berikutnya wajib beralasan dan tercatat."}</p>`, a === "kirim" ? "Kirim" : "Konfirmasi");
      if (!ok) return;
    }
    setBusy(true);
    try {
      const { picks, cats } = collect(); const al = out.querySelector("#alasan");
      const n = await saveDay({ rid, tgl, sl, picks, cats, recs, aksi: a, alasan: al ? al.value : "", canConfirm });
      const t = n ? `Berhasil: ${n} catatan ${a === "draf" ? "disimpan sebagai Draf" : a === "kirim" ? "dikirim" : "dikonfirmasi ke orang tua"}.` : "Tidak ada perubahan untuk disimpan.";
      lastMsg = { ok: true, text: t }; toast(t); setBusy(false); reload();
    } catch (e) { const t = "Gagal: " + (errText ? errText(e) : (e.message || "terjadi kesalahan")) + " Data belum berubah, silakan coba lagi."; toast(t, "err"); banner(false, t); setBusy(false); }
  });
}

/** Rekap: hitung per siswa. Penyebut % hadir = jumlah hari efektif rombel (tanggal berbeda yang memiliki catatan). */
export function hitungRekap(sl, recs, hanyaKonfirmasi) {
  const use = hanyaKonfirmasi ? recs.filter(r => r.alur === "dikonfirmasi") : recs;
  const hari = new Set(use.map(r => r.tanggal)).size;
  const rows = sl.map(s => {
    const o = { H: 0, S: 0, I: 0, A: 0 };
    use.forEach(r => { if (r.siswaId === s.id && o[r.kehadiran] !== undefined) o[r.kehadiran]++; });
    const t = o.H + o.S + o.I + o.A;
    return { s, ...o, t, belum: Math.max(0, hari - t), p: hari ? Math.round(o.H / hari * 1000) / 10 : 0 };
  });
  return { hari, rows };
}
export const PENYEBUT = "Persentase hadir = Hadir ÷ hari efektif rombel pada periode (jumlah tanggal berbeda yang memiliki catatan presensi). Hari yang tidak ada catatan untuk siswa tersebut dihitung “Belum diisi” dan tetap ada di penyebut.";

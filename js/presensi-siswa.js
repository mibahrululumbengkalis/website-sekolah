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

/**
 * Render formulir presensi harian ke `out`.
 * cls: kelas CSS tabel (admin: {wrap:"tbl-wrap",tbl:"t"}; guru: {wrap:"wrapx",tbl:"gtbl"}).
 */
export function renderDay(out, { rid, rn, tgl, sl, recs, canConfirm, cls, reload, errText }) {
  const r = ringkas(sl, recs);
  const anyConf = sl.some(s => (recs.get(s.id) || {}).alur === "dikonfirmasi");
  const chip = a => a ? `<span class="pill ${a === "dikonfirmasi" ? "diterima" : "baru"}">${ALUR[a]}</span>` : `<span class="muted small">Belum diisi</span>`;
  out.innerHTML = `<div class="${cls.card || ""}"><p class="muted small" style="margin-top:0">${esc(rn)} · ${esc(fmtDate(tgl))} — Belum diisi ${r.belum} · Draf ${r.draf} · Dikirim ${r.dikirim} · Dikonfirmasi ${r.dikonfirmasi}.
    Orang tua hanya melihat data berstatus <b>Dikonfirmasi</b>.</p>
    ${sl.length ? `<div class="${cls.wrap}"><table class="${cls.tbl}"><thead><tr><th>Nama</th>${ST.map(([k, l]) => `<th class="c">${cls.short ? k : l}</th>`).join("")}<th>Status</th><th>Catatan</th></tr></thead><tbody>
    ${sl.map(s => { const o = recs.get(s.id) || {}; return `<tr><td>${esc(s.nama)}</td>${ST.map(([k]) => `<td class="c"><input type="radio" name="st_${esc(s.id)}" value="${k}" ${o.kehadiran === k ? "checked" : ""} style="margin:0"></td>`).join("")}<td>${chip(o.alur)}</td><td><input type="text" name="ct_${esc(s.id)}" value="${esc(o.catatan || "")}" maxlength="120" style="margin:0;min-width:120px"></td></tr>`; }).join("")}</tbody></table></div>
    ${anyConf ? `<label class="f" style="margin-top:12px">Alasan koreksi (wajib bila mengubah status yang sudah Dikonfirmasi)<input type="text" id="alasan" maxlength="200" placeholder="mis. salah input, orang tua melapor sakit"></label>` : ""}
    <div class="${cls.acts}" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost" data-a="allh" type="button">Semua hadir</button><button class="btn btn-ghost" data-a="draf" type="button">Simpan draf</button><button class="btn" data-a="kirim" type="button">Simpan &amp; kirim</button>${canConfirm ? `<button class="btn" data-a="konfirmasi" type="button">Konfirmasi ke orang tua</button>` : ""}</div>` : `<div class="empty">Belum ada siswa aktif di rombel ini.</div>`}</div>`;
  const collect = () => {
    const picks = {}, cats = {};
    sl.forEach(s => { const c = out.querySelector(`input[name="st_${s.id}"]:checked`); if (c) picks[s.id] = c.value; cats[s.id] = (out.querySelector(`input[name="ct_${s.id}"]`) || {}).value || ""; });
    return { picks, cats };
  };
  let busy = false;
  out.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
    const a = b.dataset.a;
    if (a === "allh") { out.querySelectorAll("input[type=radio][value=H]").forEach(x => x.checked = true); return; }
    if (busy) return; busy = true; out.querySelectorAll("[data-a]").forEach(x => x.disabled = true);
    try {
      if (a === "konfirmasi" && !confirm("Tampilkan presensi ini kepada orang tua masing-masing siswa?")) throw null;
      const { picks, cats } = collect();
      const al = out.querySelector("#alasan");
      const n = await saveDay({ rid, tgl, sl, picks, cats, recs, aksi: a, alasan: al ? al.value : "", canConfirm });
      toast(n ? "Presensi tersimpan" : "Tidak ada perubahan");
      busy = false; reload();
    } catch (e) { if (e) toast(errText ? errText(e) : (e.message || "Gagal"), "err"); busy = false; out.querySelectorAll("[data-a]").forEach(x => x.disabled = false); }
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

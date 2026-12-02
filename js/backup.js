// Pencadangan & pemulihan data (khusus admin): ekspor seluruh koleksi ke JSON bertanda tangan checksum,
// pulihkan dengan pratinjau + mode aman. Akun login (Firebase Authentication) tidak termasuk dalam berkas.
import { db, auth, collection, doc, getDocs, getCountFromServer, writeBatch, serverTimestamp, Timestamp, listTop, addDoc } from "./firebase.js";
import { $, esc, toast, fmtDate } from "./util.js";

export const GRUP = [
  ["akademik", "Akademik (siswa, rombel, presensi, nilai, rapor, jadwal, jurnal, tugas, kegiatan, tenaga)", ["akademik", "rombel", "siswa", "riwayat_rombel", "mutasi", "presensi_siswa", "presensi_log", "mapel", "nilai", "rapor", "kurikulum", "jadwal", "jurnal", "tugas", "kegiatan", "tenaga", "info_ortu"]],
  ["keuangan", "Keuangan & aset", ["kas", "anggaran", "aset", "aset_log"]],
  ["website", "Website & PPDB (berita, galeri, pengumuman, pendaftar, pesan, pengaturan)", ["settings", "berita", "slider", "pengumuman", "guru", "galeri", "fasilitas", "program", "ppdb", "pesan"]],
  ["akun", "Data akun pegawai & orang tua (tautan peran/anak; bukan kata sandi)", ["pegawai", "wali"]],
  ["presensiguru", "Presensi guru (tanpa foto selfie)", ["presensi"]],
  ["foto", "Foto selfie presensi guru (berukuran besar)", ["presensi_foto"]]
];
const WHITELIST = new Set(GRUP.flatMap(g => g[2])); // 'admins' & 'backup_log' sengaja tidak termasuk
const VERSI = 1;
const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

const enc = v => {
  if (v && typeof v === "object") {
    if (typeof v.toMillis === "function") return { __ts: v.toMillis() };
    if (Array.isArray(v)) return v.map(enc);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  }
  return v;
};
const dec = v => {
  if (v && typeof v === "object") {
    if (typeof v.__ts === "number" && Object.keys(v).length === 1) return Timestamp.fromDate(new Date(v.__ts));
    if (Array.isArray(v)) return v.map(dec);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
  }
  return v;
};
export async function sha256(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function hitung(names) {
  const o = {};
  await Promise.all(names.map(async n => { try { o[n] = (await getCountFromServer(collection(db, n))).data().count; } catch { o[n] = 0; } }));
  return o;
}
const logBackup = (jenis, n, koleksi, checksum) => addDoc(collection(db, "backup_log"), { jenis, waktu: serverTimestamp(), oleh: (auth.currentUser && auth.currentUser.uid) || "", dokumen: n, koleksi, checksum: checksum || "" });

/** Hari sejak cadangan terakhir (null bila belum pernah). Dipakai dasbor. */
export async function cadanganTerakhir() {
  try {
    const l = (await listTop("backup_log", "waktu", 20)).filter(x => x.jenis === "backup");
    if (!l.length) return null;
    const ms = l[0].waktu && l[0].waktu.toMillis ? l[0].waktu.toMillis() : 0;
    return { hari: Math.floor((Date.now() - ms) / 864e5), waktu: ms };
  } catch { return undefined; }
}

export function backupTab(ctx) {
  const logErr = e => { console.error("[err]", (e && (e.code || e.name)) || "error"); toast(ctx.errMsg(e), "err"); };
  return async function backup(main) {
    const allNames = GRUP.flatMap(g => g[2]);
    main.innerHTML = `<div class="top"><h1>Pencadangan &amp; Pemulihan</h1></div><div id="bk-last" class="muted small" style="margin-bottom:12px">Memuat riwayat…</div>
      <div class="card card-body"><h3 style="margin-top:0">1. Unduh cadangan</h3>
        <p class="muted small">Pilih bagian yang dicadangkan. Berkas JSON memuat checksum untuk memastikan isinya utuh saat dipulihkan. Setiap dokumen dihitung 1 pembacaan (kuota paket gratis 50.000/hari).</p>
        <div id="bk-g">${GRUP.map(([k, l, ns]) => `<label class="f" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type="checkbox" data-g="${k}" ${k === "foto" ? "" : "checked"} style="margin-top:4px;width:auto"><span>${esc(l)} <span class="muted small" data-c="${k}"></span></span></label>`).join("")}</div>
        <div class="acts" style="margin-top:12px"><button class="btn" id="bk-go">Unduh cadangan (JSON)</button></div><div id="bk-msg" class="muted small" style="margin-top:8px"></div></div>
      <div class="card card-body" style="margin-top:16px"><h3 style="margin-top:0">2. Pulihkan dari berkas</h3>
        <p class="muted small"><b>Hanya pulihkan dari berkas cadangan buatan Anda sendiri.</b> Akun login tidak ikut dicadangkan; dokumen pegawai/orang tua hanya tersambung bila akun dengan UID yang sama masih ada.</p>
        <label class="f">Berkas cadangan (.json)<input type="file" id="rs-f" accept=".json,application/json"></label><div id="rs-prev" class="muted small"></div>
        <div id="rs-opt" hidden><label class="f">Mode<select id="rs-mode"><option value="tambah">Aman: hanya tambah dokumen yang belum ada</option><option value="timpa">Timpa: dokumen ber-ID sama diganti isi berkas</option></select></label>
          <label class="f" id="rs-cw" hidden>Ketik <b>PULIHKAN</b> untuk menimpa<input id="rs-ct" autocomplete="off"></label>
          <div class="acts"><button class="btn btn-danger" id="rs-go">Pulihkan</button></div></div><div id="rs-msg" class="muted small" style="margin-top:8px"></div></div>
      <details class="card card-body" style="margin-top:16px"><summary style="cursor:pointer;font-weight:700">3. Prosedur pemulihan data</summary><ol style="line-height:1.7">
        <li><b>Rutin:</b> unduh cadangan setiap bulan, dan <b>wajib</b> sebelum kenaikan kelas, pergantian semester, atau impor besar. Simpan di dua tempat (mis. Google Drive pribadi + flashdisk), beri nama bertanggal.</li>
        <li><b>Salah hapus/ubah sebagian:</b> pulihkan dengan mode <i>Aman</i> (hanya menambah yang hilang). Bila perlu mengembalikan isi lama, gunakan mode <i>Timpa</i> hanya untuk bagian terkait.</li>
        <li><b>Kehilangan data luas:</b> pastikan <code>firestore.rules</code> sudah dipublikasikan dan akun admin ada (dokumen <code>admins/UID</code>), lalu pulihkan semua bagian dengan mode <i>Timpa</i>.</li>
        <li><b>Akun login:</b> bila akun dihapus dari Authentication, buat ulang lewat Akun Pegawai/Akun Orang Tua lalu tautkan ulang (UID baru). Dokumen lama dengan UID lama perlu dihapus.</li>
        <li><b>Setelah pulih:</b> cek Dashboard (jumlah siswa, rombel, saldo kas), buka satu rapor dan satu presensi, lalu catat kejadian dan tanggalnya.</li>
        <li>Rincian lengkap ada di berkas <code>docs/PEMULIHAN-DATA.md</code> pada repositori.</li></ol></details>`;
    const paint = async () => {
      const l = (await listTop("backup_log", "waktu", 8).catch(() => []));
      const b = l.find(x => x.jenis === "backup"); const ms = b && b.waktu && b.waktu.toMillis ? b.waktu.toMillis() : 0; const hari = ms ? Math.floor((Date.now() - ms) / 864e5) : null;
      $("#bk-last").innerHTML = (hari === null ? `<b style="color:#b45309">Belum pernah dicadangkan.</b>` : `Cadangan terakhir: <b>${fmtDate(new Date(ms).toISOString())}</b> (${hari} hari lalu)${hari > 30 ? ` — <b style="color:#b45309">sudah lebih dari 30 hari</b>` : ""}.`)
        + (l.length ? ` Riwayat: ${l.slice(0, 5).map(x => `${x.jenis === "backup" ? "cadangan" : "pemulihan"} ${esc(fmtDate(x.waktu))} (${x.dokumen} dok.)`).join("; ")}.` : "");
    };
    paint();
    hitung(allNames).then(c => GRUP.forEach(([k, , ns]) => { const e = main.querySelector(`[data-c="${k}"]`); if (e) e.textContent = `· ${ns.reduce((n, x) => n + (c[x] || 0), 0)} dokumen`; }));

    let busy = false;
    $("#bk-go").onclick = async ev => {
      if (busy) return; busy = true; ev.target.disabled = true; const msg = $("#bk-msg");
      try {
        const ns = GRUP.filter(g => $(`[data-g="${g[0]}"]`).checked).flatMap(g => g[2]); if (!ns.length) throw new Error("Pilih minimal satu bagian.");
        const koleksi = {}; let total = 0;
        for (const n of ns) { msg.textContent = `Membaca ${n}…`; const s = await getDocs(collection(db, n)); koleksi[n] = s.docs.map(d => ({ id: d.id, data: enc(d.data()) })); total += s.size; }
        const body = JSON.stringify(koleksi); const checksum = await sha256(body);
        const out = JSON.stringify({ aplikasi: "website-sekolah-mibu", versi: VERSI, dibuat: new Date().toISOString(), dokumen: total, checksum, koleksi });
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out], { type: "application/json" })); a.download = `cadangan-mibu-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href);
        await logBackup("backup", total, ns, checksum); msg.textContent = `Selesai: ${total} dokumen dari ${ns.length} koleksi. Simpan berkas di dua tempat.`; toast("Cadangan diunduh"); paint();
      } catch (e) { msg.textContent = ""; if (e && !e.code) toast(e.message, "err"); else logErr(e); }
      busy = false; ev.target.disabled = false;
    };

    let parsed = null;
    $("#rs-f").onchange = async e => {
      const f = e.target.files[0]; parsed = null; $("#rs-opt").hidden = true; const pv = $("#rs-prev"); if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        if (j.aplikasi !== "website-sekolah-mibu" || j.versi !== VERSI || typeof j.koleksi !== "object") throw new Error("Bukan berkas cadangan aplikasi ini (atau versi tidak cocok).");
        const ok = (await sha256(JSON.stringify(j.koleksi))) === j.checksum; if (!ok) throw new Error("Checksum tidak cocok: berkas rusak atau diubah. Pemulihan dibatalkan.");
        const skip = Object.keys(j.koleksi).filter(n => !WHITELIST.has(n));
        parsed = { j, names: Object.keys(j.koleksi).filter(n => WHITELIST.has(n)) };
        pv.innerHTML = `<p>Berkas valid · dibuat ${esc(fmtDate(j.dibuat))} · ${j.dokumen} dokumen.${skip.length ? ` <b>Dilewati (tidak diizinkan): ${esc(skip.join(", "))}</b>` : ""}</p>
          <div class="tbl-wrap"><table class="t"><thead><tr><th>Pulihkan?</th><th>Koleksi</th><th>Dokumen</th></tr></thead><tbody>${parsed.names.map(n => `<tr><td><input type="checkbox" data-r="${esc(n)}" checked style="width:auto"></td><td>${esc(n)}</td><td>${j.koleksi[n].length}</td></tr>`).join("")}</tbody></table></div>`;
        $("#rs-opt").hidden = false;
      } catch (err) { pv.innerHTML = `<b style="color:var(--red)">${esc(err.message || "Berkas tidak dapat dibaca.")}</b>`; }
    };
    $("#rs-mode").onchange = e => { $("#rs-cw").hidden = e.target.value !== "timpa"; };
    $("#rs-go").onclick = async ev => {
      if (busy || !parsed) return; const timpa = $("#rs-mode").value === "timpa";
      const pilih = [...main.querySelectorAll("[data-r]")].filter(x => x.checked).map(x => x.dataset.r); if (!pilih.length) return toast("Pilih koleksi yang dipulihkan", "err");
      if (timpa && $("#rs-ct").value.trim() !== "PULIHKAN") return toast("Ketik PULIHKAN untuk mengonfirmasi mode timpa", "err");
      if (!timpa && !confirm("Pulihkan dokumen yang belum ada dari berkas?")) return;
      busy = true; ev.target.disabled = true; const msg = $("#rs-msg"); let ditulis = 0, dilewati = 0;
      try {
        for (const n of pilih) {
          let ada = new Set(); if (!timpa) { msg.textContent = `Memeriksa ${n}…`; ada = new Set((await getDocs(collection(db, n))).docs.map(d => d.id)); }
          const baris = parsed.j.koleksi[n].filter(r => { if (!timpa && ada.has(r.id)) { dilewati++; return false; } return typeof r.id === "string" && r.id && !r.id.includes("/"); });
          for (const part of chunk(baris, 400)) { msg.textContent = `Memulihkan ${n}… (${ditulis}/${pilih.reduce((s, x) => s + parsed.j.koleksi[x].length, 0)})`; const b = writeBatch(db); part.forEach(r => b.set(doc(db, n, r.id), dec(r.data))); await b.commit(); ditulis += part.length; }
        }
        await logBackup("pulih", ditulis, pilih, parsed.j.checksum);
        msg.textContent = `Selesai: ${ditulis} dokumen dipulihkan${dilewati ? `, ${dilewati} sudah ada (dilewati)` : ""}. Periksa Dashboard untuk memastikan jumlah data.`; toast("Pemulihan selesai"); paint();
      } catch (e) { msg.textContent = `Terhenti setelah ${ditulis} dokumen. Aman diulang dengan mode Aman (yang sudah masuk dilewati).`; logErr(e); }
      busy = false; ev.target.disabled = false;
    };
  };
}

import {
  configured, db, auth, listCol, collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, serverTimestamp,
  getCountFromServer, query, where, getDocs, signInWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail
} from "./firebase.js";
import { $, $$, esc, safeUrl, fmtDate, toast, compressImage, today } from "./util.js";
import { DEFAULT_SETTINGS } from "./defaults.js";
import { presensiTabs } from "./admin-presensi.js";
import { akademikTabs, cfg as akCfg } from "./admin-akademik.js";
import { pembelajaranTabs } from "./admin-pembelajaran.js";
import { backupTab, cadanganTerakhir } from "./backup.js";

const root = $("#root");
const state = { user: null, tab: "dashboard", counts: {}, admin: true, peran: [], canGuru: false };

/* ---------- Skema data ---------- */
const COLS = {
  kurikulum: { label: "Kurikulum", cols: ["mapelId", "tingkat", "jamPekan", "capaian"], sort: (a, b) => String(a.tingkat).localeCompare(String(b.tingkat)) || String(a.mapelId).localeCompare(String(b.mapelId)),
    init: () => ({ tingkat: "Semua", jamPekan: 2 }),
    fields: [{ k: "mapelId", l: "Mata pelajaran", t: "select", opts: [["", "—"]] }, { k: "tingkat", l: "Tingkat", t: "select", opts: ["Semua", "1", "2", "3", "4", "5", "6"] }, { k: "jamPekan", l: "Jam pelajaran per pekan", t: "number" }, { k: "capaian", l: "Capaian / tujuan pembelajaran", t: "textarea", rows: 5 }] },
  kegiatan: { label: "Kegiatan Madrasah", cols: ["tanggalMulai", "judul", "kategori", "rombelId"], sort: (a, b) => String(b.tanggalMulai).localeCompare(String(a.tanggalMulai)),
    init: () => ({ tanggalMulai: today(), kategori: "Akademik", rombelId: "" }),
    fields: [{ k: "judul", l: "Nama kegiatan", req: 1 }, { k: "kategori", l: "Kategori", t: "select", opts: ["Akademik", "Keagamaan", "Olahraga & Seni", "Rapat", "Libur", "Lainnya"] }, { k: "tanggalMulai", l: "Tanggal mulai", t: "date", req: 1 }, { k: "tanggalSelesai", l: "Tanggal selesai (opsional)", t: "date" }, { k: "rombelId", l: "Untuk rombel", t: "select", opts: [["", "Semua"]] }, { k: "deskripsi", l: "Keterangan", t: "textarea", rows: 4 }] },
  info_ortu: { label: "Info Orang Tua", cols: ["tanggal", "judul", "rombelId"], sort: (a, b) => String(b.tanggal).localeCompare(String(a.tanggal)),
    init: () => ({ tanggal: today(), rombelId: "" }),
    fields: [{ k: "judul", l: "Judul", req: 1 }, { k: "tanggal", l: "Tanggal", t: "date", req: 1 }, { k: "rombelId", l: "Ditujukan ke", t: "select", opts: [["", "Semua orang tua"]] }, { k: "isi", l: "Isi informasi", t: "textarea", rows: 6, req: 1 }] },
  aset: { label: "Inventaris Aset", cols: ["kode", "nama", "kategori", "lokasi", "kondisi", "jumlah"], sort: (a, b) => String(a.kode || "").localeCompare(String(b.kode || "")) || String(a.nama).localeCompare(String(b.nama)),
    init: () => ({ jumlah: 1, kondisi: "Baik" }),
    fields: [{ k: "kode", l: "Kode / No. inventaris" }, { k: "nama", l: "Nama aset", req: 1 }, { k: "kategori", l: "Kategori (mis. Meja, Elektronik, Buku)" }, { k: "lokasi", l: "Lokasi (mis. Kelas 1A)" }, { k: "kondisi", l: "Kondisi", t: "select", opts: ["Baik", "Rusak ringan", "Rusak berat", "Dihapuskan"] }, { k: "jumlah", l: "Jumlah", t: "number" }, { k: "tahun", l: "Tahun perolehan" }, { k: "nilai", l: "Nilai perolehan (Rp)", t: "number" }, { k: "ket", l: "Keterangan", t: "textarea", rows: 3 }] },
  aset_log: { label: "Aktivitas Aset", cols: ["tanggal", "aset", "jenis", "ket"], sort: (a, b) => String(b.tanggal).localeCompare(String(a.tanggal)),
    init: () => ({ tanggal: today(), jenis: "Pemeliharaan" }),
    fields: [{ k: "tanggal", l: "Tanggal", t: "date", req: 1 }, { k: "aset", l: "Nama / kode aset", req: 1 }, { k: "jenis", l: "Jenis aktivitas", t: "select", opts: ["Pemeliharaan", "Perbaikan", "Pemindahan", "Peminjaman", "Penghapusan", "Pengadaan"] }, { k: "ket", l: "Keterangan", t: "textarea", rows: 3 }, { k: "biaya", l: "Biaya (Rp, bila ada)", t: "number" }] },
  rombel: { label: "Rombel / Kelas", cols: ["nama", "tingkat", "waliKelas", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0) || String(a.nama).localeCompare(String(b.nama)),
    init: () => ({ urutan: 1 }),
    fields: [{ k: "nama", l: "Nama rombel (mis. 1A)", req: 1 }, { k: "tingkat", l: "Tingkat (1–6)", t: "number" }, { k: "waliKelas", l: "Wali kelas" }, { k: "urutan", l: "Urutan", t: "number" }] },
  mapel: { label: "Mata Pelajaran", cols: ["nama", "kelompok", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0),
    init: () => ({ urutan: 1 }),
    fields: [{ k: "nama", l: "Nama mata pelajaran", req: 1 }, { k: "kelompok", l: "Kelompok (mis. Umum, Agama)" }, { k: "urutan", l: "Urutan di rapor", t: "number" }] },
  anggaran: { label: "Anggaran", cols: ["tapel", "jenis", "kategori", "uraian", "jumlah"], sort: (a, b) => String(b.tapel).localeCompare(String(a.tapel)) || String(a.kategori).localeCompare(String(b.kategori)),
    init: () => ({ jenis: "Pengeluaran" }),
    fields: [{ k: "tapel", l: "Tahun pelajaran (mis. 2026/2027)", req: 1 }, { k: "jenis", l: "Jenis", t: "select", opts: ["Penerimaan", "Pengeluaran"] }, { k: "kategori", l: "Kategori (samakan dengan Buku Kas)", req: 1 }, { k: "uraian", l: "Uraian" }, { k: "jumlah", l: "Jumlah (Rp)", t: "number", req: 1 }] },
  pengumuman: { label: "Pengumuman", cols: ["tanggal", "judul"], sort: (a, b) => String(b.tanggal).localeCompare(String(a.tanggal)),
    init: () => ({ tanggal: today() }),
    fields: [{ k: "judul", l: "Judul", req: 1 }, { k: "tanggal", l: "Tanggal", t: "date", req: 1 }, { k: "isi", l: "Isi pengumuman", t: "textarea", req: 1 }, { k: "penulis", l: "Penulis (mis. Panitia)" }, { k: "tag", l: "Label (mis. Akademik, PPDB)" }, { k: "tautan", l: "Tautan terkait (https://…, opsional)" }, { k: "labelTautan", l: "Teks tombol tautan (mis. Lihat Info)" }, { k: "gambar", l: "Gambar (opsional)", t: "image", w: 800, lim: 150000 }] },
  berita: { label: "Berita", cols: ["gambar", "tanggal", "judul", "kategori"], sort: (a, b) => String(b.tanggal).localeCompare(String(a.tanggal)),
    init: () => ({ tanggal: today(), penulis: "Admin" }),
    fields: [{ k: "judul", l: "Judul", req: 1 }, { k: "tanggal", l: "Tanggal", t: "date", req: 1 }, { k: "kategori", l: "Kategori (mis. Kegiatan, Prestasi)" }, { k: "penulis", l: "Penulis" }, { k: "ringkasan", l: "Ringkasan singkat", t: "textarea", rows: 3 }, { k: "isi", l: "Isi berita (pisahkan paragraf dengan baris kosong)", t: "textarea", rows: 10, req: 1 }, { k: "gambar", l: "Gambar utama", t: "image", w: 1000, lim: 200000 }] },
  slider: { label: "Slide Beranda", cols: ["gambar", "judul", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0),
    init: () => ({ urutan: 1 }),
    fields: [{ k: "judul", l: "Judul slide", req: 1 }, { k: "sub", l: "Keterangan singkat", t: "textarea", rows: 3 }, { k: "urutan", l: "Urutan tampil", t: "number" }, { k: "gambar", l: "Gambar latar (disarankan lanskap)", t: "image", w: 1400, q: .65, lim: 220000 }] },
  guru: { label: "Guru & Staf", cols: ["foto", "nama", "jabatan", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0),
    init: () => ({ urutan: 1, kategori: "Guru" }),
    fields: [{ k: "nama", l: "Nama lengkap", req: 1 }, { k: "jabatan", l: "Jabatan (mis. Guru Kelas)", req: 1 }, { k: "kategori", l: "Kategori", t: "select", opts: ["Guru", "Staf"] }, { k: "mapel", l: "Mapel / kelas" }, { k: "urutan", l: "Urutan tampil", t: "number" }, { k: "foto", l: "Foto", t: "image", w: 500 }] },
  galeri: { label: "Galeri", cols: ["foto", "judul", "tanggal"], sort: (a, b) => String(b.tanggal).localeCompare(String(a.tanggal)),
    init: () => ({ tanggal: today() }),
    fields: [{ k: "judul", l: "Judul kegiatan", req: 1 }, { k: "tanggal", l: "Tanggal", t: "date", req: 1 }, { k: "deskripsi", l: "Keterangan", t: "textarea" }, { k: "foto", l: "Foto", t: "image", w: 1000, req: 1 }] },
  fasilitas: { label: "Fasilitas", cols: ["foto", "nama", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0),
    init: () => ({ urutan: 1 }),
    fields: [{ k: "nama", l: "Nama fasilitas", req: 1 }, { k: "deskripsi", l: "Deskripsi", t: "textarea" }, { k: "urutan", l: "Urutan tampil", t: "number" }, { k: "foto", l: "Foto", t: "image", w: 800 }] },
  program: { label: "Program Unggulan", cols: ["ikon", "judul", "urutan"], sort: (a, b) => (a.urutan || 0) - (b.urutan || 0),
    init: () => ({ urutan: 1, ikon: "⭐" }),
    fields: [{ k: "judul", l: "Nama program", req: 1 }, { k: "ikon", l: "Ikon (emoji)" }, { k: "deskripsi", l: "Deskripsi", t: "textarea" }, { k: "urutan", l: "Urutan tampil", t: "number" }] }
};

const SETTINGS = [
  { g: "Identitas & Beranda", f: [
    { k: "nama", l: "Nama madrasah", req: 1 }, { k: "tagline", l: "Tagline" }, { k: "logo", l: "Logo", t: "image", w: 256, lim: 60000 },
    { k: "subjudul", l: "Sub nama (mis. Madrasah Ibtidaiyah)" }, { k: "warnaUtama", l: "Warna utama (kode hex, mis. #1b4398)" }, { k: "warnaAksen", l: "Warna aksen (kode hex, mis. #f5b82e)" },
    { k: "heroJudul", l: "Judul besar beranda (dipakai bila belum ada Slide)" }, { k: "heroTagline", l: "Kalimat tebal di bawah judul beranda" }, { k: "heroSub", l: "Sub judul beranda", t: "textarea" },
    { k: "heroGambar", l: "Gambar latar beranda", t: "image", w: 1400, q: .65, lim: 220000 }] },
  { g: "Sambutan Kepala Madrasah", f: [
    { k: "kepala", l: "Nama kepala madrasah" }, { k: "sambutanNama", l: "Sebutan jabatan" }, { k: "sambutanJudul", l: "Judul sambutan" },
    { k: "sambutanTeks", l: "Isi sambutan (pisahkan paragraf dengan baris kosong)", t: "textarea", rows: 8 },
    { k: "sambutanFoto", l: "Foto kepala madrasah", t: "image", w: 600, lim: 120000 }] },
  { g: "Profil Madrasah", f: [
    { k: "visi", l: "Visi", t: "textarea" }, { k: "misi", l: "Misi (satu poin per baris)", t: "textarea", rows: 6 },
    { k: "sejarah", l: "Sejarah singkat", t: "textarea", rows: 6 },
    { k: "npsn", l: "NPSN" }, { k: "nsm", l: "NSM" }, { k: "akreditasi", l: "Akreditasi" }, { k: "tahunBerdiri", l: "Tahun berdiri" },
    { k: "statusSekolah", l: "Status (Negeri/Swasta)" }, { k: "kurikulum", l: "Kurikulum" }] },
  { g: "Statistik Beranda (kosongkan untuk menyembunyikan)", f: [
    { k: "statSiswa", l: "Jumlah peserta didik" }, { k: "statGuru", l: "Jumlah guru & staf" }, { k: "statRombel", l: "Jumlah rombel" }, { k: "statEkskul", l: "Jumlah ekstrakurikuler" }] },
  { g: "Kontak & Media Sosial", f: [
    { k: "alamat", l: "Alamat lengkap", t: "textarea" }, { k: "telp", l: "Telepon" }, { k: "wa", l: "WhatsApp (mis. 081234567890)" }, { k: "email", l: "Email" },
    { k: "jam", l: "Jam layanan" }, { k: "mapEmbed", l: "URL embed Google Maps (opsional; jika kosong dipakai alamat)" },
    { k: "facebook", l: "URL Facebook" }, { k: "instagram", l: "URL Instagram" }, { k: "youtube", l: "URL YouTube" }] },
  { g: "PPDB", f: [
    { k: "ppdbBuka", l: "Pendaftaran online dibuka", t: "checkbox" }, { k: "ppdbTahun", l: "Tahun ajaran (mis. 2027/2028)" }, { k: "ppdbKuota", l: "Kuota (angka)" },
    { k: "ppdbInfo", l: "Keterangan PPDB", t: "textarea" }, { k: "ppdbSyarat", l: "Persyaratan (satu per baris)", t: "textarea", rows: 5 },
    { k: "ppdbAlur", l: "Alur pendaftaran (satu langkah per baris)", t: "textarea", rows: 5 }] }
];

/* ---------- Pembangun form ---------- */
function fieldHTML(f, v) {
  const val = v ?? "";
  const req = f.req ? " required" : "";
  const lab = `${esc(f.l)}${f.req ? ' <span class="req">*</span>' : ""}`;
  if (f.t === "textarea") return `<label class="f">${lab}<textarea name="${f.k}" rows="${f.rows || 4}"${req}>${esc(val)}</textarea></label>`;
  if (f.t === "select") return `<label class="f">${lab}<select name="${f.k}">${f.opts.map(o => { const [ov, ol] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(ov)}" ${String(val) === String(ov) ? "selected" : ""}>${esc(ol)}</option>`; }).join("")}</select></label>`;
  if (f.t === "checkbox") return `<label class="f"><input type="checkbox" name="${f.k}" ${val ? "checked" : ""}>${lab}</label>`;
  if (f.t === "image") {
    const u = safeUrl(val);
    return `<div class="imgf"><label class="f">${lab}<input type="file" accept="image/*" data-img="${f.k}" data-w="${f.w || 1000}" data-q="${f.q || .75}" data-lim="${f.lim || 300000}"></label>
      <input type="hidden" name="${f.k}" value="${esc(u)}"><img class="prev" ${u ? `src="${esc(u)}"` : "hidden"} alt="">
      <button type="button" class="btn btn-ghost btn-sm" data-clear="${f.k}" style="margin-top:8px" ${u ? "" : "hidden"}>Hapus gambar</button></div>`;
  }
  const type = ["number", "date", "time"].includes(f.t) ? f.t : "text";
  return `<label class="f">${lab}<input type="${type}" name="${f.k}" value="${esc(val)}"${req}></label>`;
}
function readForm(form, fields) {
  const o = {};
  for (const f of fields) {
    const el = form.elements[f.k];
    if (f.t === "checkbox") o[f.k] = el.checked;
    else if (f.t === "number") o[f.k] = Number(el.value) || 0;
    else o[f.k] = String(el.value || "").trim();
  }
  return o;
}
function wireImages(scope) {
  scope.addEventListener("change", async e => {
    const inp = e.target.closest("input[data-img]"); if (!inp || !inp.files[0]) return;
    const box = inp.closest(".imgf");
    try {
      const url = await compressImage(inp.files[0], +inp.dataset.w, +inp.dataset.q, +inp.dataset.lim);
      box.querySelector("input[type=hidden]").value = url;
      const p = box.querySelector(".prev"); p.src = url; p.hidden = false;
      box.querySelector("[data-clear]").hidden = false;
    } catch (err) { toast(err.message, "err"); inp.value = ""; }
  });
  scope.addEventListener("click", e => {
    const b = e.target.closest("[data-clear]"); if (!b) return;
    const box = b.closest(".imgf");
    box.querySelector("input[type=hidden]").value = ""; box.querySelector("input[type=file]").value = "";
    box.querySelector(".prev").hidden = true; b.hidden = true;
  });
}
function modal(html) {
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="box">${html}</div>`;
  m.addEventListener("mousedown", e => { if (e.target === m) m.remove(); });
  // Anti klik ganda: submit kedua dalam 2 detik diabaikan (mencegah transaksi ganda)
  m.addEventListener("submit", e => {
    const f = e.target; if (!(f instanceof HTMLFormElement)) return;
    if (f.dataset.lock) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    f.dataset.lock = "1"; setTimeout(() => { delete f.dataset.lock; }, 2000);
  }, true);
  document.body.appendChild(m); wireImages(m);
  return m;
}
const errMsg = e => (e && e.code === "permission-denied") ? "Ditolak oleh aturan keamanan. Pastikan akun sudah terdaftar sebagai admin." : (e.message || "Terjadi kesalahan");

/* ---------- Login ---------- */
function viewSetup() {
  root.innerHTML = `<div class="login"><div class="card card-body"><h2>Firebase belum dikonfigurasi</h2>
    <p>Isi file <code>firebase-config.js</code> dengan konfigurasi web app dari Firebase Console, lalu muat ulang halaman ini. Langkah lengkap ada di <code>README.md</code>.</p>
    <a class="btn btn-ghost" href="index.html">← Ke website</a></div></div>`;
}
function viewLogin(msg = "") {
  root.innerHTML = `<div class="login"><div class="card card-body"><img src="icons/logo-192.png" alt="" style="width:72px;height:72px;display:block;margin:0 auto 10px"><h2 style="text-align:center">Selamat Datang</h2><p class="muted" style="text-align:center">MI Bahrul Ulum<br>Masuk dengan akun Anda (admin, guru, atau orang tua)</p>
    <form class="form" id="f-login"><label class="f">Email<input type="email" name="email" required autocomplete="username"></label>
    <label class="f">Kata sandi<input type="password" name="pw" required autocomplete="current-password"></label>
    <button class="btn" type="submit">Masuk</button><div id="login-msg">${msg}</div>
    <button class="btn btn-ghost btn-sm" type="button" id="forgot">Lupa kata sandi</button></form>
    </div></div>`;
  $("#f-login").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target; const b = f.querySelector("button[type=submit]"); b.disabled = true;
    try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.pw.value); }
    catch (err) { $("#login-msg").innerHTML = `<div class="alert warn">Email atau kata sandi salah.</div>`; b.disabled = false; }
  });
  $("#forgot").addEventListener("click", async () => {
    const em = $("#f-login").email.value.trim(); if (!em) return toast("Isi email terlebih dahulu", "err");
    toast("Hubungi admin atau operator madrasah untuk dibuatkan kata sandi sementara.");
  });
}
function viewDenied(user) {
  root.innerHTML = `<div class="login"><div class="card card-body"><h2>Akun belum terdaftar</h2><p>Akun ini belum memiliki akses (admin atau guru aktif). Hubungi admin madrasah dan sebutkan kode akun berikut:</p>
    <p><code style="word-break:break-all;user-select:all">${esc(user.uid)}</code></p>
    <button class="btn btn-ghost" id="out">Keluar</button></div></div>`;
  $("#out").addEventListener("click", () => signOut(auth));
}

/* ---------- Shell ---------- */
const TABS = [["dashboard", "Dashboard"], ["berita", "Berita"], ["pengumuman", "Pengumuman"], ["slider", "Slide Beranda"], ["guru", "Guru & Staf"], ["galeri", "Galeri"], ["fasilitas", "Fasilitas"],
  ["program", "Program"], ["ppdb", "Pendaftar PPDB"], ["pesan", "Pesan Masuk"], ["presensi", "Presensi Hari Ini"], ["rekap", "Rekap Presensi"],
  ["pegawai", "Akun Pegawai"], ["presensiset", "Pengaturan Presensi"], ["pengaturan", "Pengaturan Website"],
  ["siswa", "Data Siswa"], ["rombel", "Rombel / Kelas"], ["naik", "Kenaikan & Kelulusan"], ["absen", "Presensi Siswa"], ["rekapsiswa", "Rekap Presensi Siswa"],
  ["mapel", "Mata Pelajaran"], ["nilai", "Input Nilai"], ["rapor", "Rapor"], ["kas", "Buku Kas"], ["anggaran", "Anggaran"], ["realisasi", "Realisasi Anggaran"], ["akad", "Pengaturan Akademik"], ["tenaga", "Data Tenaga"], ["kurikulum", "Kurikulum"], ["jadwal", "Jadwal Pelajaran"], ["jurnal", "Jurnal Mengajar"], ["tugas", "Tugas & Asesmen"], ["kegiatan", "Kegiatan"], ["backup", "Pencadangan"],
  ["laporan", "Laporan Ringkas"], ["persetujuan", "Persetujuan Rapor"], ["wali", "Akun Orang Tua"], ["info_ortu", "Info Orang Tua"], ["aset", "Inventaris Aset"], ["aset_log", "Aktivitas Aset"]];
const MENU = [
  ["Dashboard", "dashboard", ["dashboard"]],
  ["Website", "berita", ["berita", "pengumuman", "slider", "guru", "galeri", "fasilitas", "program", "ppdb", "pesan", "pengaturan"]],
  ["Presensi Guru", "presensi", ["presensi", "rekap", "pegawai", "presensiset"]],
  ["Kesiswaan", "siswa", ["siswa", "rombel", "naik", "absen", "rekapsiswa", "wali", "info_ortu"]],
  ["Akademik", "mapel", ["mapel", "kurikulum", "jadwal", "jurnal", "tugas", "nilai", "rapor", "persetujuan", "kegiatan", "akad"]],
  ["Keuangan", "kas", ["kas", "anggaran", "realisasi"]],
  ["Sarpras", "aset", ["aset", "aset_log"]],
  ["Laporan", "laporan", ["laporan"]],
  ["Sistem", "backup", ["backup"]]
];
// Hak akses menu: admin penuh; pegawai berperan hanya melihat menu perannya
const ROLE_TABS = { operator: ["tenaga", "siswa", "rombel", "naik", "absen", "rekapsiswa", "wali", "info_ortu", "mapel", "kurikulum", "jadwal", "jurnal", "tugas", "kegiatan", "nilai", "rapor", "akad"], kepala: ["laporan", "persetujuan", "rekapsiswa", "jadwal", "jurnal", "tugas", "kegiatan", "realisasi"], bendahara: ["kas", "anggaran", "realisasi"], sarpras: ["aset", "aset_log"] };
const allowed = k => state.admin || (state.peran || []).some(p => (ROLE_TABS[p] || []).includes(k));
const openGrp = new Set();

const IC = {
  dashboard: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  berita: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h6M7 12h10M7 16h10"/>',
  pengumuman: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  slider: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  guru: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.4"/><path d="M17 14c2.5 0 4 1.5 4 4"/>',
  galeri: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M3 17l5-4 4 3 3-3 6 5"/>',
  fasilitas: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  program: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  ppdb: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3.5-5.5 7-5.5s7 2 7 5.5"/><path d="M19 8v6M16 11h6"/>',
  pesan: '<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5A8 8 0 1 1 21 12z"/>',
  presensi: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  rekap: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 17v-5M12 17V8M16 17v-3"/>',
  pegawai: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  presensiset: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  pengaturan: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14 0 18M12 3c-3 3.5-3 14 0 18"/>',
  kurikulum: '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/>',
  jadwal: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M8 13h3M13 13h3M8 17h3"/>',
  jurnal: '<path d="M6 3h11a2 2 0 0 1 2 2v16H8a2 2 0 0 1-2-2z"/><path d="M10 8h6M10 12h6M10 16h3"/>',
  tugas: '<path d="M9 11l2 2 4-4"/><rect x="4" y="3" width="16" height="18" rx="2"/>',
  kegiatan: '<path d="M12 2l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17l-5.9 3 1.2-6.5L2.5 8.9 9.1 8z"/>',
  backup: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  tenaga: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.5 2.7-5.5 6-5.5s6 2 6 5.5M17 7h4M17 11h4M17 15h4"/>',
  siswa: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21c0-4 3-6 7-6s7 2 7 6"/>',
  rombel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
  naik: '<path d="M12 20V6M6 12l6-6 6 6"/>',
  absen: '<path d="M5 12l4 4 10-10"/><rect x="3" y="3" width="18" height="18" rx="3"/>',
  rekapsiswa: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 17v-5M12 17V8M16 17v-3"/>',
  mapel: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
  nilai: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  rapor: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
  kas: '<rect x="3" y="6" width="18" height="13" rx="2"/><circle cx="12" cy="12.5" r="2.6"/>',
  anggaran: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  realisasi: '<circle cx="12" cy="12" r="9"/><path d="M12 12V3M12 12l6 4"/>',
  akad: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  wali: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="10" r="2"/><path d="M17 14c2 0 4 1 4 4"/>',
  info_ortu: '<path d="M4 4h16v12H8l-4 4z"/><path d="M8 9h8M8 12h5"/>',
  aset: '<path d="M3 8l9-5 9 5v10l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v10"/>',
  aset_log: '<path d="M12 8v5l3 2"/><circle cx="12" cy="12" r="9"/>',
  laporan: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  persetujuan: '<path d="M5 12l4 4 10-10"/><rect x="3" y="3" width="18" height="18" rx="3"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  ext: '<path d="M14 3h7v7M21 3l-9 9M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'
};
const ico = (k, cls = "") => `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[k] || ""}</svg>`;

async function count(col, ...w) {
  try { return (await getCountFromServer(w.length ? query(collection(db, col), ...w) : collection(db, col))).data().count; } catch { return 0; }
}
async function loadCounts() {
  const [peng, guru, gal, ppdb, ppdbBaru, pesanBaru] = await Promise.all([
    count("pengumuman"), count("guru"), count("galeri"), count("ppdb"),
    count("ppdb", where("status", "==", "baru")), count("pesan", where("dibaca", "==", false))]);
  state.counts = { peng, guru, gal, ppdb, ppdbBaru, pesanBaru };
}

/* ---------- Tahun pelajaran & semester (bagian atas) ---------- */
const canTP = () => state.admin || (state.peran || []).includes("operator");
function tpOptions(cur) {
  const y = new Date().getFullYear(); const set = new Set([cur]);
  for (let i = -2; i <= 2; i++) set.add(`${y + i}/${y + i + 1}`);
  return [...set].sort();
}
function tpHTML() {
  const c = state.cfg || {}; const tp = c.tapel || "–", sm = c.semester || "Ganjil";
  if (!canTP()) return `<span class="tp-pill" title="Tahun pelajaran & semester aktif">TP ${esc(tp)} · ${esc(sm)}</span>`;
  return `<span class="tp" title="Tahun pelajaran & semester aktif"><select id="tp-t" aria-label="Tahun pelajaran">${tpOptions(tp).map(t => `<option ${t === tp ? "selected" : ""}>${esc(t)}</option>`).join("")}</select><select id="tp-s" aria-label="Semester">${["Ganjil", "Genap"].map(t => `<option ${t === sm ? "selected" : ""}>${t}</option>`).join("")}</select></span>`;
}
function wireTP() {
  const t = $("#tp-t"), s = $("#tp-s"); if (!t) return;
  const save = async () => {
    t.disabled = s.disabled = true;
    try { await setDoc(doc(db, "akademik", "config"), { tapel: t.value, semester: s.value, updatedAt: serverTimestamp() }, { merge: true }); state.cfg = { ...state.cfg, tapel: t.value, semester: s.value }; window.__tapel = t.value; toast(`Periode aktif: TP ${t.value} · ${s.value}`); await renderTab(); }
    catch (e) { toast(errMsg(e), "err"); t.value = state.cfg.tapel; s.value = state.cfg.semester; }
    t.disabled = s.disabled = false;
  };
  t.onchange = save; s.onchange = save;
}
function wireBnav(groups) {
  const nav = $("#bnav"), sheet = $("#bsheet"); if (!nav) return;
  const close = () => { sheet.hidden = true; };
  nav.onclick = e => {
    const b = e.target.closest("[data-bg]"); if (!b) return;
    const g = groups.find(x => x[0] === b.dataset.bg); if (!g) return;
    if (g[2].length === 1) { location.hash = g[2][0]; close(); return; }
    $("#bs-list").innerHTML = `<h4>${esc(g[0])}</h4>${g[2].map(k => `<a href="#${k}" class="${state.tab === k ? "on" : ""}">${esc((TABS.find(t => t[0] === k) || [])[1])}</a>`).join("")}`;
    sheet.hidden = false;
  };
  sheet.onclick = e => { if (e.target === sheet || e.target.closest("a")) close(); };
}

async function shell() {
  try { state.cfg = await akCfg(); } catch { state.cfg = {}; }
  if (state.admin) await loadCounts();
  const c = state.counts;
  const badge = k => k === "ppdb" && c.ppdbBaru ? `<span class="cnt">${c.ppdbBaru}</span>` : k === "pesan" && c.pesanBaru ? `<span class="cnt">${c.pesanBaru}</span>` : "";
  const groups = MENU.map(([gl, gi, ks0]) => [gl, gi, ks0.filter(allowed)]).filter(g => g[2].length);
  const tglStr = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date());
  const mail = (state.user && state.user.email) || "Admin";
  root.innerHTML = `<div class="shell"><aside class="side" id="side"><div class="brand-a"><img src="icons/logo-192.png" alt=""><h2>${state.admin ? "Admin" : "Panel"} MI Bahrul Ulum</h2></div>
    <nav>${MENU.map(([gl, gi, ks0]) => { const ks = ks0.filter(allowed); if (!ks.length) return "";
      if (ks0.length === 1 && ks[0] === gi) return `<div class="mg mg-solo-w" data-g="${esc(gl)}"><a href="#${ks[0]}" data-t="${ks[0]}" class="mg-h mg-solo ${state.tab === ks[0] ? "on" : ""}" title="${esc(gl)}">${ico(gi)}<span>${gl}</span></a></div>`; const on = ks.includes(state.tab) || openGrp.has(gl); if (ks.includes(state.tab)) openGrp.add(gl);
      const nb = ks.reduce((n, k) => n + (k === "ppdb" ? c.ppdbBaru || 0 : k === "pesan" ? c.pesanBaru || 0 : 0), 0);
      return `<div class="mg ${on ? "open" : ""}" data-g="${esc(gl)}"><button type="button" class="mg-h" title="${esc(gl)}">${ico(gi)}<span>${gl}</span>${nb ? `<span class="cnt">${nb}</span>` : ""}<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
      <div class="mg-b">${ks.map(k => `<a href="#${k}" data-t="${k}" class="${state.tab === k ? "on" : ""}"><span>${(TABS.find(t => t[0] === k) || [])[1]}</span>${badge(k)}</a>`).join("")}</div></div>`; }).join("")}</nav>
    <div class="foot-links"><a href="index.html" target="_blank" rel="noopener" title="Lihat website">${ico("ext")}<span>Lihat website</span></a>${state.canGuru ? `<a href="guru.html" title="Portal Guru">${ico("guru")}<span>Portal Guru</span></a>` : ""}<a href="#" id="logout" title="Keluar">${ico("out")}<span>Keluar</span></a></div></aside>
    <button type="button" class="edge-toggle" id="coll" aria-label="Ciutkan menu" title="Ciutkan / lebarkan menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
    <div class="scrim" id="scrim"></div>
    <div class="content"><header class="topbar"><button class="menu-btn" id="menu" aria-label="Menu">${ico("menu")}</button><span class="sp"></span>${tpHTML()}
      <span class="datepill">${ico("presensi")}<span>${esc(tglStr)}</span></span>
      <span class="avatar" title="${esc(mail)}">${esc(mail.charAt(0).toUpperCase())}</span></header>
    <main class="main" id="main"></main></div></div>
    <nav class="bnav" id="bnav" aria-label="Navigasi">${groups.map(([gl, gi, ks]) => `<button type="button" data-bg="${esc(gl)}" class="${ks.includes(state.tab) ? "on" : ""}">${ico(gi)}<span>${esc(gl)}</span></button>`).join("")}</nav>
    <div class="bsheet" id="bsheet" hidden><div class="bs-in"><div id="bs-list"></div></div></div>`;
  wireTP(); wireBnav(groups);
  const side = $("#side"), scrim = $("#scrim"), shellEl = $(".shell");
  try { if (localStorage.getItem("mibu-side") === "min") shellEl.classList.add("min"); } catch {}
  const coll = $("#coll"), syncColl = () => { const m = shellEl.classList.contains("min"); coll.setAttribute("aria-label", m ? "Lebarkan menu" : "Ciutkan menu"); coll.setAttribute("aria-expanded", m ? "false" : "true"); };
  syncColl();
  coll.addEventListener("click", () => { shellEl.classList.toggle("min"); syncColl(); try { localStorage.setItem("mibu-side", shellEl.classList.contains("min") ? "min" : "full"); } catch {} });
  const closeNav = () => { side.classList.remove("open"); scrim.classList.remove("on"); };
  $("#menu").addEventListener("click", () => { side.classList.add("open"); scrim.classList.add("on"); });
  scrim.addEventListener("click", closeNav);
  side.addEventListener("click", e => {
    const h = e.target.closest(".mg-h");
    if (h && shellEl.classList.contains("min") && window.innerWidth > 900) { shellEl.classList.remove("min"); syncColl(); try { localStorage.setItem("mibu-side", "full"); } catch {} h.parentElement.classList.add("open"); openGrp.add(h.parentElement.dataset.g); return; }
    if (h) { const g = h.parentElement; g.classList.toggle("open"); const n = g.dataset.g; g.classList.contains("open") ? openGrp.add(n) : openGrp.delete(n); return; }
    if (e.target.closest("a[data-t]")) closeNav();
  });
  $("#logout").addEventListener("click", e => { e.preventDefault(); signOut(auth); });
  await renderTab();
}
async function renderTab() {
  const old = $("#main");
  const main = old.cloneNode(false); // elemen baru agar event listener tab sebelumnya tidak menumpuk
  old.replaceWith(main);
  main.innerHTML = `<div class="loading">Memuat…</div>`;
  $$(".side a[data-t]").forEach(a => a.classList.toggle("on", a.dataset.t === state.tab));
  { const g = $(`.side a[data-t="${state.tab}"]`); if (g) { const mg = g.closest(".mg"); mg.classList.add("open"); openGrp.add(mg.dataset.g); } }
  try {
    if (state.tab === "dashboard") await tabDashboard(main);
    else if (COLS[state.tab]) {
      const nm = (x, y) => String(x.nama).localeCompare(String(y.nama), "id", { numeric: true });
      if (state.tab === "info_ortu") { const rb = await listCol("rombel"); COLS.info_ortu.fields[2].opts = [["", "Semua orang tua"], ...rb.sort(nm).map(r => [r.id, "Orang tua rombel " + r.nama])]; }
      if (state.tab === "kegiatan") { const rb = await listCol("rombel"); COLS.kegiatan.fields[4].opts = [["", "Semua"], ...rb.sort(nm).map(r => [r.id, r.nama])]; }
      if (state.tab === "kurikulum") { const mp = await listCol("mapel"); COLS.kurikulum.fields[0].opts = [["", "—"], ...mp.sort(nm).map(r => [r.id, r.nama])]; }
      await tabCrud(main, state.tab);
    }
    else if (state.tab === "ppdb") await tabPpdb(main);
    else if (state.tab === "pesan") await tabPesan(main);
    else if (state.tab === "presensi") await P.hari(main);
    else if (state.tab === "rekap") await P.rekap(main);
    else if (state.tab === "pegawai") await P.pegawai(main);
    else if (state.tab === "presensiset") await P.setelan(main);
    else if (state.tab === "pengaturan") await tabSettings(main);
    else if (AK[state.tab]) await AK[state.tab](main);
  } catch (e) { console.error("[err]", e && (e.code || e.name)); main.innerHTML = `<div class="alert warn">${esc(errMsg(e))}</div>`; }
}
window.addEventListener("cfg-changed", async () => { try { state.cfg = await akCfg(); const t = $("#tp-t"), s = $("#tp-s"); if (t) { t.innerHTML = tpOptions(state.cfg.tapel).map(x => `<option ${x === state.cfg.tapel ? "selected" : ""}>${esc(x)}</option>`).join(""); s.value = state.cfg.semester; } } catch {} });
window.addEventListener("hashchange", () => {
  const t = location.hash.slice(1);
  if (TABS.some(([k]) => k === t) && allowed(t) && state.user) { state.tab = t; renderTab(); }
});

/* ---------- Tab: Dashboard ---------- */
async function tabDashboard(main) {
  const c = state.counts; const cf = state.cfg || {};
  const safe = async (fn, d) => { try { return await fn(); } catch { return d; } };
  const wibDate = d => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(d);
  const tgl = wibDate(new Date()), awal = wibDate(new Date(Date.now() - 20 * 864e5));
  const num = n => new Intl.NumberFormat("id-ID").format(n);
  const rpf = n => "Rp " + num(Math.round(n));
  main.innerHTML = `<div class="db"><div class="top"><h1>Dashboard</h1></div><div class="loading">Memuat ringkasan…</div></div>`;
  const [siswa, rombel, presR, rapor, kas, peg, cb, hg, ppdbAll] = await Promise.all([
    safe(() => listCol("siswa"), []), safe(() => listCol("rombel"), []),
    safe(async () => (await getDocs(query(collection(db, "presensi_siswa"), where("tanggal", ">=", awal)))).docs.map(d => d.data()).filter(x => x.siswaId && x.tanggal <= tgl), []),
    safe(() => listCol("rapor"), []), safe(() => listCol("kas"), []), safe(() => listCol("pegawai"), []), safe(() => cadanganTerakhir(), undefined),
    safe(async () => (await getDocs(query(collection(db, "presensi"), where("tanggal", "==", tgl)))).docs.map(d => d.data()), []),
    safe(() => listCol("ppdb"), [])]);
  const pres = presR.filter(x => x.tanggal === tgl);
  const aktif = siswa.filter(s => (s.status || "aktif") === "aktif"); const L = aktif.filter(s => s.jk === "Laki-laki").length;
  const rbIsi = new Set(pres.map(x => x.rombelId)); const rbAda = rombel.filter(r => aktif.some(s => s.rombelId === r.id));
  const sudah = rbAda.filter(r => rbIsi.has(r.id)).length;
  const hadir = pres.filter(x => x.kehadiran === "H").length; const pct = pres.length ? Math.round(hadir / pres.length * 100) : null;
  const rp = rapor.filter(r => r.tapel === cf.tapel && r.semester === cf.semester); const pub = rp.filter(r => r.status === "publikasi").length;
  const saldo = kas.reduce((n, r) => n + (r.jenis === "Penerimaan" ? 1 : -1) * (Number(r.jumlah) || 0), 0);
  const ghd = hg.filter(x => x.status === "hadir").length, pegAktif = peg.filter(p => p.aktif).length;

  // Tren kehadiran siswa: persentase hadir per hari (maks. 12 hari terakhir yang ada catatan)
  const perHari = {}; for (const x of presR) { const o = perHari[x.tanggal] || (perHari[x.tanggal] = { h: 0, n: 0 }); o.n++; if (x.kehadiran === "H") o.h++; }
  const hari = Object.keys(perHari).sort().slice(-12);
  const bars = hari.length
    ? hari.map(t => { const v = perHari[t].h / perHari[t].n; return `<i style="height:${Math.max(8, Math.round(v * 100))}%" class="${t === tgl ? "now" : v < .8 ? "lo" : ""}" title="${esc(fmtDate(t))}: ${Math.round(v * 100)}% hadir"></i>`; }).join("")
    : [35, 60, 45, 75, 55, 85, 50, 70, 40, 65].map(h => `<i class="ph" style="height:${h}%"></i>`).join("");

  // Cincin kehadiran guru & pegawai
  const C = 2 * Math.PI * 50, fr = pegAktif ? Math.min(1, ghd / pegAktif) : 0;
  const ring = `<svg viewBox="0 0 120 120" class="ring" aria-hidden="true"><circle cx="60" cy="60" r="50" class="ring-bg"/><circle cx="60" cy="60" r="50" class="ring-fg" stroke-dasharray="${(C * fr).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 60 60)"/>${fr > 0 ? "" : `<circle cx="60" cy="10" r="5" class="ring-dot"/>`}</svg>`;

  // Tren pendaftar PPDB 6 bulan terakhir
  const now = new Date(), bln = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); bln.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
  const perBln = bln.map(b => ppdbAll.filter(r => { const t = r.createdAt && r.createdAt.toDate ? r.createdAt.toDate() : null; return t && `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}` === b; }).length);
  const mx = Math.max(1, ...perBln);
  const pts = perBln.map((v, i) => [i * 40, 52 - (v / mx) * 44]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1].toFixed(1)).join(" ");
  const spark = `<svg viewBox="0 0 200 56" class="spark" aria-hidden="true"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2e9f7f" stop-opacity=".35"/><stop offset="1" stop-color="#2e9f7f" stop-opacity="0"/></linearGradient></defs><path d="${line} L200 56 L0 56 Z" fill="url(#sg)"/><path d="${line}" fill="none" stroke="#2e9f7f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const funnel = `<svg viewBox="0 0 120 130" class="funnel" aria-hidden="true"><path d="M4 4h112l-14 26H18z" fill="#1f5f4a"/><path d="M20 34h80l-13 26H33z" fill="#2c8268"/><path d="M35 64h50l-12 26H47z" fill="#5fbf9f"/><path d="M48 94h24v22l-24 10z" fill="#8fe3c3"/></svg>`;
  const ppdbPct = c.ppdb ? Math.round(c.ppdbBaru / c.ppdb * 100) : 0;

  const chip = (i, cls) => `<span class="chip ${cls}">${ico(i)}</span>`;
  const mini = (href, v, l, i, cls, extra = "") => `<a class="dbc mini ${extra}" href="#${href}"><div class="mini-top"><b class="${String(v).replace(/<[^>]*>/g, "").length > 6 || /[a-z]{4,}/i.test(String(v)) ? "sm" : ""}">${v}</b>${chip(i, cls)}</div><span>${l}</span></a>`;
  const cbV = cb === undefined ? "–" : cb === null ? "Belum" : cb.hari + " hari";
  const cbWarn = cb === null || (cb && cb.hari > 30);
  const nama = (state.user && state.user.email) || "";

  main.innerHTML = `<div class="db"><div class="top"><h1>Dashboard</h1></div>
  <div class="db-row1">
    <section><h3 class="db-h">Ringkasan</h3>
      <div class="db-hero">
        <svg class="hero-wave" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true"><path d="M140 260C190 190 240 210 290 150S360 60 400 70V260Z" fill="#fff" opacity=".07"/><path d="M60 260C130 220 210 240 270 200S350 130 400 140V260Z" fill="#fff" opacity=".06"/></svg>
        <div class="hero-greet">Selamat Datang<small>${esc(nama)}${cf.tapel ? ` · TP ${esc(cf.tapel)} ${esc(cf.semester || "")}` : ""}</small></div>
        <a class="hero-item" href="#kas"><span>Saldo buku kas ${chip("kas", "c-mint")}</span><b>${rpf(saldo)}</b></a>
        <a class="hero-item" href="#siswa"><span>Siswa aktif ${chip("siswa", "c-mint")}</span><b>${num(aktif.length)} <em>(L: ${L} • P: ${aktif.length - L})</em></b></a>
      </div>
    </section>
    <section><h3 class="db-h">Akademik hari ini</h3>
      <div class="akd-grid">
        <a class="dbc ring-card" href="#rekap">${ring}<div class="ring-txt"><span>Guru &amp; pegawai hadir hari ini</span><b>${ghd}/${pegAktif}</b></div></a>
        <a class="dbc att" href="#rekapsiswa"><div class="att-txt"><span>Kehadiran siswa hari ini</span><b>${pct === null ? "–" : pct + "%"}</b><small>(${hadir}/${pres.length} tercatat)</small></div>${chip("laporan", "c-blue att-ic")}<div class="bars" aria-hidden="true">${bars}</div></a>
        ${mini("absen", `${sudah}/${rbAda.length}`, rbAda.length - sudah ? `Rombel sudah isi presensi (${rbAda.length - sudah} belum)` : "Rombel sudah isi presensi", "absen", "c-orange")}
        ${mini("rombel", num(rombel.length), "Rombel", "rombel", "c-mint")}
        ${mini("rapor", `${pub}/${rp.length}`, "Rapor terpublikasi semester ini", "rapor", "c-coral")}
        ${mini("backup", cbV, "Sejak cadangan data terakhir", "backup", "c-mint", cbWarn ? "warm" : "")}
      </div>
    </section>
  </div>
  ${cbWarn ? `<div class="alert warn" style="margin-top:14px">Data belum dicadangkan ${cb ? "lebih dari 30 hari" : "sama sekali"}. <a href="#backup">Buka Pencadangan</a>.</div>` : ""}
  <section><h3 class="db-h">Website &amp; PPDB</h3>
    <div class="web-grid">
      <a class="dbc ppdb-card" href="#ppdb">${funnel}<div class="ppdb-body">
        <div class="ppdb-row"><div><span>Total pendaftar PPDB</span><b>${num(c.ppdb)}</b></div>${spark}</div>
        <div class="db-prog" title="${ppdbPct}% masih berstatus baru"><i style="width:${ppdbPct}%"></i></div>
        <div><span>Pendaftar baru</span><b>${num(c.ppdbBaru)}</b></div></div></a>
      <div class="web-minis">
        ${mini("pengumuman", num(c.peng), "Pengumuman", "pengumuman", "c-mint")}
        ${mini("guru", num(c.guru), "Guru &amp; staf", "guru", "c-orange")}
        ${mini("galeri", num(c.gal), "Foto galeri", "galeri", "c-blue")}
        ${mini("pesan", num(c.pesanBaru), "Pesan belum dibaca", "mail", "c-blue")}
      </div>
    </div>
  </section>
  <p class="muted small" style="margin-top:18px">Foto otomatis dikompres di browser dan disimpan di database madrasah. Semua angka diambil dari data tersimpan.</p></div>`;
}

/* ---------- Tab: CRUD generik ---------- */
async function tabCrud(main, name) {
  const cfg = COLS[name];
  const rows = (await listCol(name)).sort(cfg.sort);
  const label = Object.fromEntries(cfg.fields.map(f => [f.k, f.l]));
  const cell = (r, k) => {
    const f = cfg.fields.find(x => x.k === k);
    if (f && f.t === "image") return safeUrl(r[k]) ? `<img src="${esc(safeUrl(r[k]))}" alt="">` : "–";
    if (f && f.t === "date") return esc(fmtDate(r[k]));
    if (f && f.t === "select") { const o = (f.opts || []).find(x => Array.isArray(x) && String(x[0]) === String(r[k] ?? "")); if (o) return esc(o[1]); }
    return esc(r[k] ?? "");
  };
  main.innerHTML = `<div class="top"><h1>${cfg.label}</h1><button class="btn" id="add">+ Tambah</button></div>
    <div class="tbl-wrap">${rows.length ? `<table class="t"><thead><tr>${cfg.cols.map(k => `<th>${esc((label[k] || k).split(" (")[0])}</th>`).join("")}<th></th></tr></thead><tbody>
    ${rows.map(r => `<tr>${cfg.cols.map(k => `<td>${cell(r, k)}</td>`).join("")}<td><div class="acts"><button class="btn btn-ghost btn-sm" data-e="${esc(r.id)}">Ubah</button><button class="btn btn-danger btn-sm" data-d="${esc(r.id)}">Hapus</button></div></td></tr>`).join("")}
    </tbody></table>` : `<div class="empty" style="border:0">Belum ada data. Klik “Tambah”.</div>`}</div>`;
  const edit = (r) => {
    const m = modal(`<h3>${r ? "Ubah" : "Tambah"} ${esc(cfg.label)}</h3><form class="form" id="f-edit">
      ${cfg.fields.map(f => fieldHTML(f, r ? r[f.k] : cfg.init()[f.k])).join("")}
      <div class="btns"><button type="button" class="btn btn-ghost" data-x>Batal</button><button class="btn" type="submit">Simpan</button></div></form>`);
    m.querySelector("[data-x]").addEventListener("click", () => m.remove());
    m.querySelector("#f-edit").addEventListener("submit", async e => {
      e.preventDefault(); const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
      try {
        const data = readForm(e.target, cfg.fields);
        if (r) await updateDoc(doc(db, name, r.id), { ...data, updatedAt: serverTimestamp() });
        else await addDoc(collection(db, name), { ...data, createdAt: serverTimestamp() });
        m.remove(); toast("Tersimpan"); await shell();
      } catch (err) { toast(errMsg(err), "err"); btn.disabled = false; }
    });
  };
  $("#add").addEventListener("click", () => edit(null));
  main.addEventListener("click", async e => {
    const be = e.target.closest("[data-e]"), bd = e.target.closest("[data-d]");
    if (be) edit(rows.find(r => r.id === be.dataset.e));
    if (bd && confirm("Hapus data ini? Tindakan tidak dapat dibatalkan.")) {
      try { await deleteDoc(doc(db, name, bd.dataset.d)); toast("Dihapus"); await shell(); } catch (err) { toast(errMsg(err), "err"); }
    }
  }, { once: false });
}

/* ---------- Tab: PPDB ---------- */
const STATUS = ["baru", "diproses", "diterima", "ditolak"];
async function tabPpdb(main) {
  const rows = (await listCol("ppdb")).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  main.innerHTML = `<div class="top"><h1>Pendaftar PPDB</h1><button class="btn btn-ghost" id="csv" ${rows.length ? "" : "disabled"}>Unduh CSV</button></div>
    <div class="tbl-wrap">${rows.length ? `<table class="t"><thead><tr><th>Tanggal</th><th>Nama calon</th><th>Orang tua</th><th>WhatsApp</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(fmtDate(r.createdAt))}</td><td>${esc(r.namaAnak)}</td><td>${esc(r.namaOrtu)}</td><td>${esc(r.hp)}</td>
      <td><select data-s="${esc(r.id)}" style="margin:0;padding:6px 8px">${STATUS.map(s => `<option ${r.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
      <td><div class="acts"><button class="btn btn-ghost btn-sm" data-v="${esc(r.id)}">Detail</button><button class="btn btn-danger btn-sm" data-d="${esc(r.id)}">Hapus</button></div></td></tr>`).join("")}
    </tbody></table>` : `<div class="empty" style="border:0">Belum ada pendaftar.</div>`}</div>`;
  main.addEventListener("change", async e => {
    const s = e.target.closest("select[data-s]"); if (!s) return;
    try { await updateDoc(doc(db, "ppdb", s.dataset.s), { status: s.value }); toast("Status diperbarui"); await loadCounts(); } catch (err) { toast(errMsg(err), "err"); }
  });
  main.addEventListener("click", async e => {
    const v = e.target.closest("[data-v]"), d = e.target.closest("[data-d]");
    if (v) {
      const r = rows.find(x => x.id === v.dataset.v);
      const m = modal(`<h3>Detail Pendaftar</h3><div class="detail"><dl>
        <dt>Nama</dt><dd>${esc(r.namaAnak)}</dd><dt>TTL</dt><dd>${esc(r.tempatLahir)}, ${esc(fmtDate(r.tglLahir))}</dd><dt>Jenis kelamin</dt><dd>${esc(r.jk)}</dd>
        <dt>Asal TK/RA</dt><dd>${esc(r.asalSekolah || "–")}</dd><dt>Orang tua/wali</dt><dd>${esc(r.namaOrtu)}</dd><dt>WhatsApp</dt><dd>${esc(r.hp)}</dd>
        <dt>Alamat</dt><dd>${esc(r.alamat)}</dd><dt>Catatan</dt><dd>${esc(r.catatan || "–")}</dd><dt>Nomor</dt><dd>${esc(r.id.slice(0, 8).toUpperCase())}</dd></dl></div>
        <div class="btns"><button class="btn" data-x>Tutup</button></div>`);
      m.querySelector("[data-x]").addEventListener("click", () => m.remove());
    }
    if (d && confirm("Hapus data pendaftar ini?")) {
      try { await deleteDoc(doc(db, "ppdb", d.dataset.d)); toast("Dihapus"); await shell(); } catch (err) { toast(errMsg(err), "err"); }
    }
  });
  const csv = $("#csv");
  if (csv) csv.addEventListener("click", () => {
    const cols = ["id", "namaAnak", "tempatLahir", "tglLahir", "jk", "asalSekolah", "namaOrtu", "hp", "alamat", "catatan", "status"];
    const q = v => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`; // cegah formula injection
    const out = [cols.join(",")].concat(rows.map(r => cols.map(c => q(r[c])).join(","))).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + out], { type: "text/csv;charset=utf-8" }));
    a.download = `ppdb-${today()}.csv`; a.click(); URL.revokeObjectURL(a.href);
  });
}

/* ---------- Tab: Pesan ---------- */
async function tabPesan(main) {
  const rows = (await listCol("pesan")).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  main.innerHTML = `<div class="top"><h1>Pesan Masuk</h1></div><div class="tbl-wrap">${rows.length ? `<table class="t"><thead><tr><th>Tanggal</th><th>Nama</th><th>Kontak</th><th>Pesan</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr class="${r.dibaca ? "" : "unread"}"><td>${esc(fmtDate(r.createdAt))}</td><td>${esc(r.nama)}</td><td>${esc(r.email || r.telp || "–")}</td><td>${r.subjek ? "<b>" + esc(r.subjek) + "</b> · " : ""}${esc(String(r.pesan || "").slice(0, 70))}${String(r.pesan || "").length > 70 ? "…" : ""}</td>
      <td><div class="acts"><button class="btn btn-ghost btn-sm" data-v="${esc(r.id)}">Baca</button><button class="btn btn-danger btn-sm" data-d="${esc(r.id)}">Hapus</button></div></td></tr>`).join("")}
    </tbody></table>` : `<div class="empty" style="border:0">Belum ada pesan.</div>`}</div>`;
  main.addEventListener("click", async e => {
    const v = e.target.closest("[data-v]"), d = e.target.closest("[data-d]");
    if (v) {
      const r = rows.find(x => x.id === v.dataset.v);
      const m = modal(`<h3>Pesan dari ${esc(r.nama)}</h3><p class="muted small">${esc(fmtDate(r.createdAt))}${r.email ? " · " + esc(r.email) : ""}${r.telp ? " · " + esc(r.telp) : ""}</p>${r.subjek ? `<p><b>${esc(r.subjek)}</b></p>` : ""}<p style="white-space:pre-wrap">${esc(r.pesan)}</p><div class="btns"><button class="btn" data-x>Tutup</button></div>`);
      m.querySelector("[data-x]").addEventListener("click", () => m.remove());
      if (!r.dibaca) { try { await updateDoc(doc(db, "pesan", r.id), { dibaca: true }); r.dibaca = true; v.closest("tr").classList.remove("unread"); await loadCounts(); } catch (err) { toast(errMsg(err), "err"); } }
    }
    if (d && confirm("Hapus pesan ini?")) {
      try { await deleteDoc(doc(db, "pesan", d.dataset.d)); toast("Dihapus"); await shell(); } catch (err) { toast(errMsg(err), "err"); }
    }
  });
}

/* ---------- Tab: Pengaturan ---------- */
async function tabSettings(main) {
  const snap = await getDoc(doc(db, "settings", "site"));
  const cur = { ...DEFAULT_SETTINGS, ...(snap.exists() ? snap.data() : {}) };
  const all = SETTINGS.flatMap(g => g.f);
  main.innerHTML = `<div class="top"><h1>Pengaturan Website</h1></div><form id="f-set">
    ${SETTINGS.map(g => `<div class="settings-grp"><h3>${esc(g.g)}</h3><div class="form">${g.f.map(f => fieldHTML(f, cur[f.k])).join("")}</div></div>`).join("")}
    <button class="btn" type="submit">Simpan Pengaturan</button></form>`;
  wireImages($("#f-set"));
  $("#f-set").addEventListener("submit", async e => {
    e.preventDefault(); const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const data = readForm(e.target, all);
      const size = new Blob([JSON.stringify(data)]).size;
      if (size > 950000) throw new Error("Total ukuran gambar terlalu besar. Kecilkan atau hapus salah satu gambar.");
      await setDoc(doc(db, "settings", "site"), { ...data, updatedAt: serverTimestamp() }, { merge: true });
      toast("Pengaturan tersimpan");
    } catch (err) { toast(errMsg(err), "err"); }
    btn.disabled = false;
  });
}

/* ---------- Presensi (modul terpisah) ---------- */
const P = presensiTabs({ fieldHTML, readForm, modal, errMsg, wireImages, refresh: () => renderTab() });

const AK0 = akademikTabs({ fieldHTML, readForm, modal, errMsg, wireImages, isAdmin: () => state.admin, peran: () => state.peran || [], uid: () => state.user && state.user.uid });
const PB = pembelajaranTabs({ modal, errMsg, isAdmin: () => state.admin, peran: () => state.peran || [] });
const BK = backupTab({ errMsg });
const AK = { jadwal: PB.jadwal, jurnal: PB.jurnal, tugas: PB.tugas, backup: BK, laporan: AK0.laporan, persetujuan: AK0.persetujuan, wali: AK0.wali, siswa: AK0.siswa, naik: AK0.naik, absen: AK0.absen, rekapsiswa: AK0.rekapSiswa, nilai: AK0.nilai, rapor: AK0.rapor, kas: AK0.kas, realisasi: AK0.realisasi, akad: AK0.akad, tenaga: AK0.tenaga };

/* ---------- Start ---------- */
if (!configured) viewSetup();
else onAuthStateChanged(auth, async user => {
  state.user = user;
  if (!user) return viewLogin();
  try {
    const a = await getDoc(doc(db, "admins", user.uid));
    state.admin = a.exists(); state.peran = []; state.canGuru = false;
    if (!state.admin) {
      // Bukan admin: cek akun pegawai (guru, kepala, bendahara, sarpras, tendik) atau orang tua/wali
      let peg = null, wali = false;
      try { const g = await getDoc(doc(db, "pegawai", user.uid)); if (g.exists() && g.data().aktif === true) peg = g.data(); } catch {}
      if (!peg) { try { const w = await getDoc(doc(db, "wali", user.uid)); wali = w.exists() && w.data().aktif === true; } catch {} }
      const panel = peg ? (peg.peran || []).filter(p => ROLE_TABS[p]) : [];
      if (peg && panel.length) { state.peran = panel; state.canGuru = true; }
      else if (peg || wali) { root.innerHTML = `<div class="loading">Mengalihkan ke portal…</div>`; location.replace("guru.html"); return; }
      else return viewDenied(user);
    }
  } catch (e) { return viewDenied(user); }
  const first = TABS.find(([k]) => allowed(k));
  state.tab = first ? first[0] : "dashboard";
  const t = location.hash.slice(1);
  if (TABS.some(([k]) => k === t) && allowed(t)) state.tab = t;
  shell();
});

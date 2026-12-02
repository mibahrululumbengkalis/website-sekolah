# Uji Penerimaan Tahap 1 — MI Bahrul Ulum

Arsitektur aktual: situs statis (GitHub Pages) + Firebase Auth + Firestore. Bukan Apps Script; seluruh kode sudah ada di repo (`js/`, `css/`, `firestore.rules`). Dokumen ini = struktur, matriks akses, penyiapan, dan skenario uji.

## 1. Struktur proyek
| Berkas | Fungsi |
|---|---|
| `admin.html` + `js/admin*.js`, `backup.js` | Panel admin/operator/kepala/bendahara/sarpras (satu login) |
| `guru.html` + `js/guru.js`, `guru-ext.js` | Portal guru dan orang tua |
| `presensi.html` | Presensi guru (lokasi + selfie) |
| `js/presensi-siswa.js`, `impor.js` | Modul presensi siswa bersama, impor CSV/XLSX |
| `firestore.rules` | Penegak akses di server (dipublikasikan manual di Firebase Console) |
| `docs/SKEMA-DATA.md`, `PEMULIHAN-DATA.md` | Skema koleksi, prosedur cadangan |

## 2. Matriks akses (presensi siswa)
| Peran | Baca | Catat draf/kirim | Konfirmasi | Koreksi data terkonfirmasi |
|---|---|---|---|---|
| Admin | semua | ya | ya | ya, wajib alasan + log |
| Operator | semua | ya | ya | ya, wajib alasan + log |
| Wali kelas (`walas`) | rombelnya | rombelnya | rombelnya, hanya dari status Dikirim | rombelnya, wajib alasan + log |
| Guru mapel | tidak | tidak | tidak | tidak |
| Kepala | semua (baca) | tidak | tidak | tidak |
| Orang tua | hanya anaknya & `alur == dikonfirmasi` | tidak | tidak | tidak |

## 3. Penyiapan awal
1. Firebase Console: aktifkan Authentication (Email/Password) dan Firestore; salin `firebase-config.js`.
2. Publish `firestore.rules`.
3. **Admin pertama:** Authentication → Add user (email + sandi). Salin UID. Firestore → koleksi `admins` → dokumen ber-ID UID tersebut, isi field `n: 1`. Login di `admin.html`.
4. Admin: Akademik → Pengaturan Akademik → **Inisialisasi** (tahun pelajaran, semester, KKM). Opsional **Muat data demo** (semua ID berawalan `demo-`, bisa dihapus).
5. Akun operator/guru/orang tua: buat user di Authentication, lalu daftarkan dokumen `pegawai/{uid}` atau `wali/{uid}` lewat menu Akun Pegawai / Orang Tua.

## 4. Skenario uji (centang bila lulus)
**S1 — Operator menyiapkan data.** Login operator → Tahun pelajaran & semester → Rombel → Siswa → Akun Pegawai (isi `walas`, `ajar`, `rombelAkses`) → Orang Tua (tautkan `anak` = siswa). Lulus bila data muncul di daftar dan portal pengguna terkait.
**S2 — Kirim ulang tanpa duplikat.** Guru (wali kelas) di ponsel: Presensi Siswa → Tandai semua hadir → Kirim, ulangi Kirim/klik cepat. Lulus bila di Firestore hanya ada satu dokumen `presensi_siswa/{tanggal}_{siswaId}` per siswa. *Teruji otomatis (stub).*
**S3 — Konfirmasi dan koreksi.** Wali kelas: Konfirmasi ke orang tua. Ubah satu status tanpa alasan → ditolak; isi alasan → tersimpan, `koreksiN` naik, dan ada `presensi_log/{id}_{n}` (dari, ke, alasan, oleh, waktu server). *Teruji otomatis (stub); aturan server perlu dicoba di Firebase asli.*
**S4 — Orang tua hanya melihat anaknya.** Login orang tua → Presensi Anak hanya menampilkan yang terkonfirmasi. Uji server di Firebase Console → Firestore → Rules → **Rules Playground** (Authenticated, UID orang tua):
- `get /presensi_siswa/{tanggal}_{siswaAnak}` status dikonfirmasi → **Allow**
- sama, status draf/dikirim → **Deny**
- `get /presensi_siswa/{tanggal}_{siswaLain}` → **Deny**
- `list` koleksi `presensi_siswa` tanpa filter → **Deny**
- `create`/`update` apa pun → **Deny**
Juga uji dari konsol browser orang tua: `getDocs(collection(db,"presensi_siswa"))` harus gagal `permission-denied`.
**S5 — Riwayat tetap.** Tiap dokumen presensi menyimpan `rombelId` saat dicatat (snapshot), sehingga pindah rombel/naik kelas tidak mengubah presensi lama. Uji: pindahkan siswa ke rombel lain → rekap rombel lama untuk tanggal lampau tetap memuat siswa itu; Riwayat Rombel (`riwayat_rombel`) mencatat perpindahan. Ganti semester di bilah atas → data lama tetap ada, tampil per rentang tanggal.

## 5. Batasan yang perlu diverifikasi
- Aturan keamanan belum dikompilasi/diuji di emulator; uji lewat Rules Playground sebelum dipakai resmi.
- Regulasi/kebijakan data pribadi siswa (UU PDP) perlu ditinjau oleh pihak berwenang madrasah.

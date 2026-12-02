# Skema Data — Website & Portal MI Bahrul Ulum (Firestore)

Penyimpanan memakai **Firestore** (bukan Google Sheets). Padanan istilah: *koleksi* = sheet, *dokumen* = baris, *field* = kolom.
Tipe: `str` teks · `num` angka · `int` bilangan bulat · `bool` · `date` teks `YYYY-MM-DD` · `ts` timestamp server · `arr` larik · `map` objek.
Kunci: **PK** = ID dokumen · **FK** = merujuk PK koleksi lain (disimpan sebagai teks ID). Semua koleksi di bawah privat (lihat `firestore.rules`).

## Prinsip
1. **ID stabil.** ID dokumen tidak pernah memuat nama/NISN yang bisa berubah. Siswa/rombel/mapel memakai ID otomatis Firestore; data demo berawalan `demo-`.
2. **Tiga lapis.** *Data induk* (siswa, rombel, mapel, tenaga, pegawai, wali) → *relasi* (riwayat_rombel, mutasi, penugasan guru, tautan wali–anak) → *transaksi* (presensi_siswa, presensi_log, nilai, rapor, kas).
3. **Identitas ≠ penempatan.** `siswa` hanya menyimpan identitas dan rombel terkini; setiap penempatan/kenaikan/kelulusan dicatat sebagai baris baru di `riwayat_rombel`. Kenaikan kelas dan pergantian semester tidak menghapus apa pun.
4. **Presensi** memakai kunci unik gabungan `tanggal + siswaId` dan menyimpan `rombelId` saat dicatat.

## Data induk
**siswa** — PK auto
| Field | Tipe | Keterangan |
|---|---|---|
| nama | str | wajib |
| nisn, nis | str | kunci duplikat impor (nisn) |
| jk | str | Laki-laki / Perempuan |
| tempatLahir, tglLahir(date) | str | duplikat impor: nama + tglLahir |
| alamat, namaAyah, namaIbu, wali, hp | str | |
| rombelId | FK→rombel | rombel terkini (kosong = belum ditempatkan) |
| statusMasuk, asalSekolah, tahunMasuk | str | Baru/Pindahan |
| status | str | aktif / lulus / pindah / keluar |
| demo | bool | hanya data demo |
| createdAt, updatedAt | ts | |

**rombel** — PK auto: nama, tingkat(int), waliKelas(str, label), urutan(int).
**mapel** — PK auto: nama, kelompok, urutan(int).
**tenaga** — PK auto: nama, nip, nuptk, jk, tempatLahir, tglLahir(date), jabatan, statusKepegawaian, pendidikan, tmt(date), hp, email, alamat. Duplikat impor: nuptk, nip, atau nama+tglLahir. (NIK sengaja tidak disimpan.)
**akademik/config** — dokumen tunggal: tapel, semester, bTugas, bUH, bUTS, bUAS, kkm, kepala, nipKepala, tempat, jenjang.

## Akun & relasi akses
**admins/{uid}** — dibuat manual di Console. **pegawai/{uid}** (PK = UID Auth): nama, email, aktif(bool), peran(arr: guru, operator, kepala, bendahara, sarpras, tendik), walas(arr FK→rombel), ajar(arr `rombelId|mapelId`), ajarMapel, ajarRombel, rombelAkses(arr FK→rombel).
**wali/{uid}** (PK = UID Auth): nama, email, aktif, anak(arr FK→siswa), rombelAkses(arr FK→rombel).

## Relasi riwayat
**riwayat_rombel** — PK auto: siswaId(FK), siswaNama, tapel, rombelId(FK), rombelNama, dariRombel, aksi(penempatan/naik/lulus/…), createdAt.
**mutasi** — PK auto: siswaId(FK), nama, jenis(masuk/keluar), tanggal(date), keterangan, rombelNama, createdAt.

## Transaksi
**presensi_siswa** — PK = `<tanggal>_<siswaId>` (unik per hari per siswa)
| Field | Tipe | Keterangan |
|---|---|---|
| siswaId | FK→siswa | |
| tanggal | date | tidak boleh melewati hari ini (WIB) |
| rombelId | FK→rombel | **rombel saat dicatat** (tidak berubah bila siswa pindah kelas) |
| kehadiran | str | H / S / I / A. Siswa tanpa dokumen = **Belum diisi** (hanya tampilan, tidak disimpan) |
| catatan | str ≤120 | |
| alur | str | `draf` → `dikirim` → `dikonfirmasi` |
| koreksiN | int | jumlah koreksi atas data terkonfirmasi |
| dicatatOleh | str | UID pengguna terakhir yang menulis |
| dikonfirmasiOleh, dikonfirmasiAt | str, ts | diisi saat konfirmasi |
| updatedAt | ts | waktu server |

**presensi_log** — PK = `<tanggal>_<siswaId>_<n>` (n = koreksiN). Hanya ditambah, tidak diubah: siswaId, tanggal, rombelId, dari, ke, alasan(≥3 karakter), oleh(UID), waktu(ts server). Ditulis satu batch dengan presensi yang dikoreksi; aturan server menolak koreksi tanpa log yang cocok.
**nilai** — PK `<tapel>_<semester>_<rombelId>_<mapelId>`: tapel, semester, rombelId, mapelId, data(map siswaId → {tugas, uh, uts, uas}), updatedAt.
**rapor** — PK `<tapel>_<semester>_<siswaId>`: siswaId, nama, nisn, nis, rombelId, rombelNama, tapel, semester, status(draf/diperiksa/publikasi), nilai(arr {mapelId, nama, kelompok, akhir, predikat}), sikap, catatan, sakit, izin, alpa, updatedAt.
**kas** — PK auto: tanggal(date), jenis(Penerimaan/Pengeluaran), kategori, uraian, jumlah(num > 0), bukti.
**anggaran** — PK auto: tapel, jenis, kategori, uraian, jumlah.
**aset** — kode, nama, kategori, lokasi, kondisi, jumlah, tahun, nilai, ket · **aset_log** — tanggal, aset, jenis, ket, biaya · **info_ortu** — judul, tanggal, rombelId(FK, kosong = semua), isi.
**presensi** (guru) — PK `<uid>_<tanggal>_<jenis>`: lihat modul Presensi Guru.

## Aturan proses (ringkas)
| Aturan | Pelaksanaan |
|---|---|
| Alur presensi Draf → Dikirim → Dikonfirmasi | Wali kelas: draf/kirim/konfirmasi untuk rombelnya (konfirmasi hanya dari status Dikirim). Admin/operator juga dapat mengonfirmasi. Orang tua hanya dapat membaca `alur == dikonfirmasi` untuk anaknya (aturan server). |
| Koreksi data terkonfirmasi | Wajib alasan, waktu server, UID pengguna → `presensi_log`; ditegakkan `firestore.rules`. |
| Persentase hadir | Hadir ÷ **hari efektif rombel** (jumlah tanggal berbeda yang punya catatan pada periode). Siswa tanpa catatan pada hari efektif = Belum diisi (tetap di penyebut). Dijelaskan pada setiap laporan. |
| Validasi di server | `firestore.rules`: bentuk dokumen, nilai enum, ID = tanggal_siswaId, tanggal ≤ hari ini, UID pencatat = pengguna, jumlah kas > 0, nama wajib. |
| Cegah transaksi ganda | ID dokumen deterministik (presensi, nilai, rapor); submit formulir modal dikunci 2 detik; tombol dinonaktifkan selama proses; impor melewati duplikat sehingga aman diulang. |
| Batch | Presensi 200 dokumen/batch (6/batch untuk koreksi berlog, batas akses aturan); impor 200/batch. |
| Inisialisasi aman diulang | Pengaturan Akademik → *Inisialisasi pengaturan* (tidak menimpa), *Muat data demo* (ID `demo-*`, tidak menambah ulang), *Hapus data demo*. |
| Impor | CSV/XLSX → pemetaan kolom → pratinjau (baru / sudah ada / ganda / error) → impor. Duplikat dilewati atau diperbarui (pilihan). |
| Log teknis | Konsol hanya mencatat kode galat, tanpa isi dokumen/nama/NISN. |
| Lampiran | Tidak ada Drive/Storage; foto disimpan sebagai data URL kecil di Firestore (paket Spark). Tidak ada lampiran siswa/orang tua. |

## Tahap 5 — Pembelajaran & sistem
| Koleksi | ID | Isi utama | Tulis | Baca |
|---|---|---|---|---|
| `kurikulum` | acak | mapelId, tingkat, jamPekan, capaian | operator/admin | pegawai |
| `jadwal` | `{tapel}_{semester}_{rombelId}_{hari}_{jamKe}` | tapel, semester, rombelId, hari(1–6), jamKe, mapelId atau ket, mulai, selesai | operator/admin | pegawai; wali per rombelAkses |
| `jurnal` | `{tanggal}_{rombelId}_{mapelId}` | materi, kegiatan, catatan, dicatatOleh | guru yang mengajar (`ajar`) | guru terkait, walas, kepala, operator |
| `tugas` | acak | tapel, semester, rombelId, mapelId, judul, jenis, tenggat, deskripsi, guruUid | guru pemilik | pegawai terkait; wali per rombel |
| `kegiatan` | acak | judul, kategori, tanggalMulai/Selesai, rombelId ('' = semua), deskripsi | operator/admin | pegawai; wali (rombel '' atau miliknya) |
| `backup_log` | acak | waktu, aksi, ringkasan | admin | admin |

Jadwal tidak menyimpan guru: jadwal guru diturunkan dari `pegawai.ajar` ("rombelId|mapelId").

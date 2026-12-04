<?php
// Aturan akses — terjemahan langsung dari firestore.rules yang berlaku di Firebase (Desember 2026).
// Setiap blok "allow" dievaluasi terpisah; galat di dalam blok (mis. field tidak ada) = blok bernilai false.
declare(strict_types=1);

final class Ctx {
  public ?string $uid;
  public bool $admin = false;
  public ?stdClass $peg = null;
  public ?stdClass $wali = null;
  public function __construct(?string $uid) {
    $this->uid = $uid;
    if ($uid !== null) {
      $this->admin = Store::raw('admins', $uid) !== null;
      $this->peg = Store::raw('pegawai', $uid);
      $this->wali = Store::raw('wali', $uid);
    }
  }
  public function auth(): bool { return $this->uid !== null; }
  public function isAdmin(): bool { return $this->admin; }
  public function isPegawai(): bool { return $this->peg !== null && ($this->peg->aktif ?? null) === true; }
  public function isWali(): bool { return $this->wali !== null && ($this->wali->aktif ?? null) === true; }
  private static function arr(?stdClass $o, string $k): array {
    if ($o === null) throw new RuleErr('no doc');
    $v = $o->$k ?? [];
    if (!is_array($v)) throw new RuleErr('not list');
    return $v;
  }
  public function walas(): array { return self::arr($this->peg, 'walas'); }
  public function ajar(): array { return self::arr($this->peg, 'ajar'); }
  public function aksesRombel(): array { return self::arr($this->peg, 'rombelAkses'); }
  public function hasPeran(string $p): bool { return $this->isPegawai() && in_array($p, self::arr($this->peg, 'peran'), true); }
  public function anak(): array { return self::arr($this->wali, 'anak'); }
  public function waliRombel(): array { return self::arr($this->wali, 'rombelAkses'); }
}

/** Field wajib ada (aturan Firestore galat bila field tidak ada) */
function F($o, string $k) {
  if (!($o instanceof stdClass) || !property_exists($o, $k)) throw new RuleErr("missing $k");
  return $o->$k;
}
/** data.get(k, default) */
function G($o, string $k, $def) {
  if (!($o instanceof stdClass)) throw new RuleErr('not map');
  return property_exists($o, $k) ? $o->$k : $def;
}
function keys($o): array { if (!($o instanceof stdClass)) throw new RuleErr('not map'); return array_keys(get_object_vars($o)); }
function hasOnly($o, array $allowed): bool { return count(array_diff(keys($o), $allowed)) === 0; }
function hasAll($o, array $req): bool { return count(array_diff($req, keys($o))) === 0; }
function strOk($v, int $max): bool { return is_string($v) && mb_strlen($v) > 0 && mb_strlen($v) <= $max; }
function strOpt($v, int $max): bool { return is_string($v) && mb_strlen($v) <= $max; }
function isNum($v): bool { return is_int($v) || is_float($v); }
/** "x in list" dengan kesamaan bertipe */
function inL($v, array $list): bool { foreach ($list as $x) if (val_eq($v, $x)) return true; return false; }
/** Nilai == request.time  ⇔  penanda waktu server */
function isReqTime($v): bool { return is_sv($v); }
/** request.resource.data.diff(resource.data).affectedKeys() */
function affected($new, $old): array {
  $a = get_object_vars($new); $b = get_object_vars($old); $o = [];
  foreach ($a as $k => $v) if (!array_key_exists($k, $b) || !val_eq($v, $b[$k])) $o[] = $k;
  foreach ($b as $k => $v) if (!array_key_exists($k, $a)) $o[] = $k;
  return $o;
}
function onlyKeys(array $keys, array $allowed): bool { return count(array_diff($keys, $allowed)) === 0; }

final class Rules {
  const ADMIN_COLS = ['akademik','rombel','siswa','riwayat_rombel','mutasi','presensi_siswa','mapel','nilai','rapor','kas','anggaran','aset','aset_log','info_ortu','presensi_log','tenaga','kurikulum','jadwal','jurnal','tugas','kegiatan','backup_log','presensi','presensi_foto','ppdb','pesan'];
  const PUBLIC_COLS = ['settings','berita','slider','pengumuman','guru','galeri','fasilitas','program'];

  /**
   * @param string $op get|list|create|update|delete
   * @param ?stdClass $R resource.data (dokumen sekarang) atau null
   * @param ?stdClass $D request.resource.data (dokumen sesudah tulis) atau null
   * @param callable $after fn(col, id): ?stdClass — keadaan sesudah batch (getAfter)
   */
  public static function allowed(Ctx $c, string $op, string $col, string $id, ?stdClass $R, ?stdClass $D, callable $after): bool {
    foreach (self::blocks($c, $col, $id, $R, $D, $after) as [$ops, $fn]) {
      if (!in_array($op, self::expand($ops), true)) continue;
      try { if ($fn() === true) return true; } catch (RuleErr $e) { /* blok gagal */ } catch (TypeError $e) { /* blok gagal */ }
    }
    return false;
  }

  private static function expand(array $ops): array {
    $o = [];
    foreach ($ops as $p) {
      if ($p === 'read') array_push($o, 'get', 'list');
      elseif ($p === 'write') array_push($o, 'create', 'update', 'delete');
      else $o[] = $p;
    }
    return $o;
  }

  private static function blocks(Ctx $c, string $col, string $id, ?stdClass $R, ?stdClass $D, callable $after): array {
    $uid = $c->uid;
    $b = [];
    $R_ = function () use ($R) { if ($R === null) throw new RuleErr('no resource'); return $R; };
    $D_ = function () use ($D) { if ($D === null) throw new RuleErr('no request data'); return $D; };

    // Generik admin: modul akademik & keuangan
    if (in_array($col, self::ADMIN_COLS, true)) $b[] = [['read', 'write'], fn() => $c->isAdmin()];

    // ---- Validasi bersama ----
    $validPos = function ($m): bool {
      return hasOnly($m, ['waktu','lat','lng','akurasi','jarak']) && isReqTime(F($m, 'waktu'))
        && isNum(F($m, 'lat')) && isNum(F($m, 'lng')) && isNum(F($m, 'akurasi')) && isNum(F($m, 'jarak'));
    };
    $presShape = function () use ($D_, $id, $uid): bool {
      $d = $D_();
      return hasOnly($d, ['siswaId','tanggal','rombelId','kehadiran','catatan','alur','koreksiN','dicatatOleh','updatedAt','dikonfirmasiOleh','dikonfirmasiAt'])
        && hasAll($d, ['siswaId','tanggal','rombelId','kehadiran','alur','koreksiN','dicatatOleh','updatedAt'])
        && is_string(F($d, 'siswaId')) && mb_strlen($d->siswaId) > 0 && mb_strlen($d->siswaId) <= 60
        && is_string(F($d, 'tanggal')) && $id === $d->tanggal . '_' . $d->siswaId
        && strcmp($d->tanggal, wib_today()) <= 0
        && is_string(F($d, 'rombelId')) && mb_strlen($d->rombelId) > 0
        && inL(F($d, 'kehadiran'), ['H','S','I','A'])
        && strOpt(G($d, 'catatan', ''), 120)
        && inL(F($d, 'alur'), ['draf','dikirim','dikonfirmasi'])
        && is_int(F($d, 'koreksiN')) && $d->koreksiN >= 0
        && F($d, 'dicatatOleh') === $uid
        && isReqTime(F($d, 'updatedAt'));
    };
    $koreksiOk = function () use ($D_, $R_, $id, $after, $uid): bool {
      $d = $D_(); $r = $R_();
      if (!is_int(F($d, 'koreksiN')) || !is_int(F($r, 'koreksiN')) || $d->koreksiN !== $r->koreksiN + 1) return false;
      $log = $after('presensi_log', $id . '_' . $d->koreksiN);
      if ($log === null) return false;
      return val_eq(F($log, 'siswaId'), F($d, 'siswaId'))
        && val_eq(F($log, 'dari'), F($r, 'kehadiran'))
        && val_eq(F($log, 'ke'), F($d, 'kehadiran'))
        && strOk(F($log, 'alasan'), 200) && mb_strlen($log->alasan) >= 3
        && F($log, 'oleh') === $uid
        && isReqTime(F($log, 'waktu'));
    };
    $konfSame = function () use ($D_, $R): bool {
      return val_eq(G($D_(), 'dikonfirmasiOleh', ''), $R === null ? '' : G($R, 'dikonfirmasiOleh', ''));
    };
    $updConfirmedOk = function () use ($D_, $R_, $koreksiOk): bool {
      $d = $D_(); $r = $R_();
      return F($d, 'alur') === 'dikonfirmasi'
        && ((val_eq(F($d, 'kehadiran'), F($r, 'kehadiran')) && val_eq(F($d, 'koreksiN'), F($r, 'koreksiN'))) || $koreksiOk());
    };
    $jadwalOk = function () use ($D_): bool {
      $d = $D_();
      return hasOnly($d, ['tapel','semester','rombelId','hari','jamKe','mulai','selesai','mapelId','ket','updatedAt'])
        && strOk(F($d, 'tapel'), 20) && inL(F($d, 'semester'), ['Ganjil','Genap']) && strOk(F($d, 'rombelId'), 60)
        && is_int(F($d, 'hari')) && $d->hari >= 1 && $d->hari <= 7 && is_int(F($d, 'jamKe')) && $d->jamKe >= 1 && $d->jamKe <= 15
        && strOpt(G($d, 'mapelId', ''), 60) && strOpt(G($d, 'ket', ''), 60) && strOpt(G($d, 'mulai', ''), 5) && strOpt(G($d, 'selesai', ''), 5);
    };
    $jurnalOk = function () use ($D_, $id, $uid, $c): bool {
      $d = $D_();
      return hasOnly($d, ['tanggal','rombelId','mapelId','materi','kegiatan','catatan','dicatatOleh','updatedAt'])
        && $id === F($d, 'tanggal') . '_' . F($d, 'rombelId') . '_' . F($d, 'mapelId')
        && is_string($d->tanggal) && strcmp($d->tanggal, wib_today()) <= 0
        && strOk(F($d, 'materi'), 300) && strOpt(G($d, 'kegiatan', ''), 600) && strOpt(G($d, 'catatan', ''), 300)
        && F($d, 'dicatatOleh') === $uid && isReqTime(F($d, 'updatedAt'))
        && inL($d->rombelId . '|' . $d->mapelId, $c->ajar());
    };
    $tugasOk = function () use ($D_, $uid, $c): bool {
      $d = $D_();
      return hasOnly($d, ['tapel','semester','rombelId','mapelId','judul','deskripsi','jenis','tenggat','guruUid','createdAt','updatedAt'])
        && inL(F($d, 'jenis'), ['Tugas','UH','UTS','UAS','Proyek','Praktik']) && strOk(F($d, 'judul'), 150) && strOpt(G($d, 'deskripsi', ''), 1000)
        && strOk(F($d, 'tenggat'), 10) && F($d, 'guruUid') === $uid && inL(F($d, 'rombelId') . '|' . F($d, 'mapelId'), $c->ajar());
    };
    $siswaOk = function () use ($D_): bool {
      $d = $D_();
      return strOk(F($d, 'nama'), 150) && strOpt(G($d, 'nisn', ''), 20) && strOpt(G($d, 'nis', ''), 20)
        && inL(G($d, 'status', 'aktif'), ['aktif','lulus','pindah','keluar'])
        && inL(G($d, 'jk', 'Laki-laki'), ['Laki-laki','Perempuan']);
    };
    $kasOk = function () use ($D_): bool {
      $d = $D_();
      return inL(F($d, 'jenis'), ['Penerimaan','Pengeluaran']) && isNum(F($d, 'jumlah')) && $d->jumlah > 0 && strOk(F($d, 'tanggal'), 10) && strOpt(G($d, 'uraian', ''), 300);
    };
    $kepala = fn() => $c->hasPeran('kepala');
    $operator = fn() => $c->hasPeran('operator');

    switch ($col) {
      case 'admins':
        $b[] = [['read'], fn() => $c->auth() && $uid === $id];
        break;

      case 'settings': case 'berita': case 'slider': case 'pengumuman':
      case 'guru': case 'galeri': case 'fasilitas': case 'program':
        $b[] = [['read'], fn() => true];
        $b[] = [['write'], fn() => $c->isAdmin()];
        break;

      case 'pesan':
        $b[] = [['create'], function () use ($D_) {
          $d = $D_();
          return hasOnly($d, ['nama','email','telp','subjek','pesan','dibaca','createdAt'])
            && strOpt(G($d, 'telp', ''), 30) && strOpt(G($d, 'subjek', ''), 150)
            && strOk(F($d, 'nama'), 100) && strOpt(F($d, 'email'), 120) && strOk(F($d, 'pesan'), 1500)
            && F($d, 'dibaca') === false && isReqTime(F($d, 'createdAt'));
        }];
        $b[] = [['read', 'update', 'delete'], fn() => $c->isAdmin()];
        break;

      case 'ppdb':
        $b[] = [['create'], function () use ($D_) {
          $d = $D_();
          $k = ['namaAnak','tempatLahir','tglLahir','jk','namaOrtu','hp','alamat','asalSekolah','catatan','status','createdAt'];
          return hasOnly($d, $k) && hasAll($d, $k)
            && strOk($d->namaAnak, 100) && strOk($d->tempatLahir, 60) && strOk($d->tglLahir, 20)
            && inL($d->jk, ['Laki-laki','Perempuan']) && strOk($d->namaOrtu, 100) && strOk($d->hp, 20)
            && strOk($d->alamat, 300) && strOpt($d->asalSekolah, 100) && strOpt($d->catatan, 500)
            && $d->status === 'baru' && isReqTime($d->createdAt);
        }];
        $b[] = [['read', 'update', 'delete'], fn() => $c->isAdmin()];
        break;

      case 'pegawai':
        $b[] = [['read'], fn() => $c->isAdmin() || ($c->auth() && $uid === $id)];
        $b[] = [['write'], fn() => $c->isAdmin()];
        break;

      case 'presensi':
        $b[] = [['get'], fn() => $c->isAdmin() || ($c->auth() && str_starts_with($id, $uid . '_'))];
        $b[] = [['list'], fn() => $c->isAdmin() || ($c->auth() && F($R_(), 'uid') === $uid)];
        $b[] = [['create'], function () use ($c, $D_, $id, $uid, $validPos) {
          if ($c->isAdmin()) return true;
          if (!$c->isPegawai()) return false;
          $d = $D_();
          if (!(F($d, 'uid') === $uid && $id === $uid . '_' . F($d, 'tanggal') && $d->tanggal === wib_today()
            && val_eq(F($d, 'nama'), F($c->peg, 'nama')))) return false;
          if (F($d, 'status') === 'hadir') return hasOnly($d, ['uid','nama','tanggal','status','masuk']) && $validPos(F($d, 'masuk'));
          return inL($d->status, ['izin','sakit','dinas']) && hasOnly($d, ['uid','nama','tanggal','status','ket']) && strOk(F($d, 'ket'), 300);
        }];
        $b[] = [['update'], function () use ($c, $D_, $R_, $uid, $validPos) {
          if ($c->isAdmin()) return true;
          if (!$c->isPegawai()) return false;
          $r = $R_(); $d = $D_();
          return F($r, 'uid') === $uid && F($r, 'status') === 'hadir' && !property_exists($r, 'pulang')
            && F($r, 'tanggal') === wib_today() && onlyKeys(affected($d, $r), ['pulang']) && $validPos(F($d, 'pulang'));
        }];
        $b[] = [['delete'], fn() => $c->isAdmin()];
        $b[] = [['read'], $kepala];
        break;

      case 'presensi_foto':
        $b[] = [['create'], function () use ($c, $D_, $id, $uid) {
          if (!$c->isPegawai()) return false;
          $d = $D_();
          return hasOnly($d, ['uid','tanggal','jenis','foto','waktu']) && F($d, 'uid') === $uid
            && inL(F($d, 'jenis'), ['masuk','pulang']) && F($d, 'tanggal') === wib_today()
            && $id === $uid . '_' . $d->tanggal . '_' . $d->jenis && isReqTime(F($d, 'waktu')) && strOk(F($d, 'foto'), 120000);
        }];
        $b[] = [['read', 'update', 'delete'], fn() => $c->isAdmin()];
        break;

      case 'siswa':
        $b[] = [['read'], fn() => $c->isPegawai() && inL(F($R_(), 'rombelId'), $c->aksesRombel())];
        $b[] = [['read'], $kepala];
        $b[] = [['get'], fn() => $c->isWali() && inL($id, $c->anak())];
        $b[] = [['read', 'delete'], $operator];
        $b[] = [['create', 'update'], fn() => $operator() && $siswaOk()];
        break;

      case 'rombel':
        $b[] = [['read'], fn() => $c->isPegawai()];
        $b[] = [['read'], fn() => $c->isWali()];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'mapel':
        $b[] = [['read'], fn() => $c->isPegawai() || $c->isWali()];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'akademik':
        $b[] = [['read'], fn() => $c->isPegawai()];
        $b[] = [['read'], fn() => $c->isWali()];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'presensi_siswa':
        $b[] = [['read'], fn() => $c->isPegawai() && ($R === null || inL(F($R, 'rombelId'), $c->walas()))];
        $b[] = [['create'], fn() => $c->isPegawai() && $presShape() && inL($D_()->rombelId, $c->walas())
          && inL($D_()->alur, ['draf','dikirim']) && $D_()->koreksiN === 0 && $konfSame()];
        $b[] = [['update'], function () use ($c, $presShape, $R_, $D_, $konfSame, $updConfirmedOk, $uid) {
          if (!($c->isPegawai() && $presShape())) return false;
          $r = $R_(); $d = $D_();
          if (!(inL(F($r, 'rombelId'), $c->walas()) && val_eq($d->rombelId, $r->rombelId))) return false;
          if (F($r, 'alur') !== 'dikonfirmasi' && val_eq($d->koreksiN, F($r, 'koreksiN'))) {
            if (inL($d->alur, ['draf','dikirim']) && $konfSame()) return true;
            if ($r->alur === 'dikirim' && $d->alur === 'dikonfirmasi' && G($d, 'dikonfirmasiOleh', '') === $uid && isReqTime(G($d, 'dikonfirmasiAt', null))) return true;
          }
          return $r->alur === 'dikonfirmasi' && $konfSame() && $updConfirmedOk();
        }];
        $b[] = [['read'], $kepala];
        $b[] = [['read'], fn() => $c->isWali() && inL(F($R_(), 'siswaId'), $c->anak()) && F($R_(), 'alur') === 'dikonfirmasi'];
        $b[] = [['read'], $operator];
        $b[] = [['create'], fn() => $operator() && $presShape() && $D_()->koreksiN === 0];
        $b[] = [['update'], fn() => $operator() && $presShape() && val_eq($D_()->rombelId, F($R_(), 'rombelId'))
          && (F($R_(), 'alur') !== 'dikonfirmasi' || $updConfirmedOk())];
        $b[] = [['delete'], fn() => $operator() && F($R_(), 'alur') !== 'dikonfirmasi'];
        break;

      case 'presensi_log':
        $b[] = [['create'], function () use ($c, $D_, $id, $uid) {
          if (!$c->isPegawai()) return false;
          $d = $D_();
          return hasOnly($d, ['siswaId','tanggal','rombelId','dari','ke','alasan','oleh','waktu'])
            && inL(F($d, 'rombelId'), $c->walas()) && F($d, 'oleh') === $uid && isReqTime(F($d, 'waktu'))
            && inL(F($d, 'dari'), ['H','S','I','A']) && inL(F($d, 'ke'), ['H','S','I','A'])
            && preg_match('/^' . preg_quote(F($d, 'tanggal') . '_' . F($d, 'siswaId') . '_', '/') . '[0-9]+$/', $id) === 1
            && strOk(F($d, 'alasan'), 200);
        }];
        $b[] = [['read'], $kepala];
        $b[] = [['read'], $operator];
        $b[] = [['create'], fn() => $operator() && F($D_(), 'oleh') === $uid && isReqTime(F($D_(), 'waktu')) && strOk(F($D_(), 'alasan'), 200)];
        break;

      case 'nilai':
        $p = explode('_', $id);
        $b[] = [['get'], fn() => $c->isPegawai() && count($p) > 3 && inL($p[2] . '|' . $p[3], $c->ajar())];
        $b[] = [['create', 'update'], function () use ($c, $D_, $p) {
          if (!$c->isPegawai()) return false;
          $d = $D_();
          return inL(F($d, 'rombelId') . '|' . F($d, 'mapelId'), $c->ajar())
            && count($p) > 3 && $p[2] === $d->rombelId && $p[3] === $d->mapelId
            && hasOnly($d, ['tapel','semester','rombelId','mapelId','data','updatedAt']);
        }];
        $b[] = [['read'], $kepala];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'rapor':
        $b[] = [['read'], fn() => $c->isPegawai() && inL(F($R_(), 'rombelId'), $c->walas())];
        $b[] = [['update'], function () use ($c, $R_, $D_) {
          if (!$c->isPegawai()) return false;
          $r = $R_(); $d = $D_();
          return inL(F($r, 'rombelId'), $c->walas()) && F($r, 'status') !== 'publikasi'
            && inL(F($d, 'status'), ['draf','diperiksa'])
            && onlyKeys(affected($d, $r), ['sikap','catatan','sakit','izin','alpa','status','updatedAt'])
            && inL(F($d, 'sikap'), ['Sangat Baik','Baik','Cukup','Perlu Bimbingan'])
            && strOpt(F($d, 'catatan'), 500);
        }];
        $b[] = [['read'], fn() => $kepala() || ($c->isWali() && inL(F($R_(), 'siswaId'), $c->anak()) && F($R_(), 'status') === 'publikasi')];
        $b[] = [['update'], fn() => $kepala() && F($R_(), 'status') === 'diperiksa' && F($D_(), 'status') === 'publikasi'
          && onlyKeys(affected($D_(), $R_()), ['status','updatedAt'])];
        $b[] = [['read'], $operator];
        $b[] = [['create'], fn() => $operator() && F($D_(), 'status') === 'draf'];
        $b[] = [['update'], fn() => $operator() && F($R_(), 'status') !== 'publikasi' && inL(F($D_(), 'status'), ['draf','diperiksa'])];
        break;

      case 'kas':
        $b[] = [['read'], $kepala];
        $b[] = [['read', 'delete'], fn() => $c->hasPeran('bendahara')];
        $b[] = [['create', 'update'], fn() => $c->hasPeran('bendahara') && $kasOk()];
        break;

      case 'anggaran':
        $b[] = [['read'], $kepala];
        $b[] = [['read', 'write'], fn() => $c->hasPeran('bendahara')];
        break;

      case 'aset': case 'aset_log':
        $b[] = [['read'], $kepala];
        $b[] = [['read', 'write'], fn() => $c->hasPeran('sarpras')];
        break;

      case 'wali':
        $b[] = [['read'], fn() => $c->isAdmin() || ($c->auth() && $uid === $id)];
        $b[] = [['write'], fn() => $c->isAdmin()];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'info_ortu':
        $b[] = [['read'], fn() => $c->isWali() && (F($R_(), 'rombelId') === '' || inL($R_()->rombelId, $c->waliRombel()))];
        $b[] = [['read', 'write'], $operator];
        break;

      case 'riwayat_rombel': case 'mutasi':
        $b[] = [['read', 'write'], $operator];
        break;

      case 'tenaga':
        $b[] = [['read', 'delete'], $operator];
        $b[] = [['create', 'update'], fn() => $operator() && strOk(F($D_(), 'nama'), 150)];
        break;

      case 'jadwal':
        $b[] = [['read'], fn() => $c->isPegawai() || ($c->isWali() && inL(F($R_(), 'rombelId'), $c->waliRombel()))];
        $b[] = [['create', 'update'], fn() => $operator() && $jadwalOk()];
        $b[] = [['delete'], $operator];
        break;

      case 'kurikulum':
        $b[] = [['read'], fn() => $c->isPegawai()];
        $b[] = [['create', 'update'], fn() => $operator() && strOk(F($D_(), 'mapelId'), 60)];
        $b[] = [['delete'], $operator];
        break;

      case 'kegiatan':
        $b[] = [['read'], fn() => $c->isPegawai() || ($c->isWali() && (F($R_(), 'rombelId') === '' || inL($R_()->rombelId, $c->waliRombel())))];
        $b[] = [['create', 'update'], fn() => $operator() && strOk(F($D_(), 'judul'), 150)];
        $b[] = [['delete'], $operator];
        break;

      case 'jurnal':
        $b[] = [['read'], fn() => $c->isPegawai() && (inL(F($R_(), 'rombelId') . '|' . F($R_(), 'mapelId'), $c->ajar())
          || inL($R_()->rombelId, $c->walas()) || $kepala() || $operator())];
        $b[] = [['create', 'update'], fn() => $c->isPegawai() && $jurnalOk()];
        break;

      case 'tugas':
        $b[] = [['read'], fn() => ($c->isPegawai() && (inL(F($R_(), 'rombelId'), $c->aksesRombel()) || $kepala() || $operator()))
          || ($c->isWali() && inL(F($R_(), 'rombelId'), $c->waliRombel()))];
        $b[] = [['create'], fn() => $c->isPegawai() && $tugasOk()];
        $b[] = [['update'], fn() => $c->isPegawai() && $tugasOk() && F($R_(), 'guruUid') === $uid];
        $b[] = [['delete'], fn() => $c->isPegawai() && F($R_(), 'guruUid') === $uid];
        break;
    }
    return $b;
  }
}

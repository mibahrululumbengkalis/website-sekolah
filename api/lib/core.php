<?php
// Inti backend MI Bahrul Ulum (pengganti Firebase): konfigurasi, koneksi database, utilitas nilai.
declare(strict_types=1);

final class ApiError extends Exception {
  public string $codeStr;
  public int $http;
  public function __construct(string $code, string $message = '', int $http = 400) {
    parent::__construct($message !== '' ? $message : $code);
    $this->codeStr = $code;
    $this->http = $http;
  }
}

/** Kesalahan saat mengevaluasi aturan (mis. field tidak ada) = aturan bernilai false. */
final class RuleErr extends Exception {}

function cfg(): array {
  static $c = null;
  if ($c !== null) return $c;
  // Urutan: variabel lingkungan → di luar public_html → api/lib/config.local.php (tidak ikut Git, diblokir .htaccess)
  $path = getenv('MIBU_CONFIG') ?: '';
  if ($path === '' || !is_file($path)) $path = dirname(__DIR__, 3) . '/mibu-config.php';
  if (!is_file($path)) $path = __DIR__ . '/config.local.php';
  if (!is_file($path)) throw new ApiError('unavailable', 'Konfigurasi server belum dibuat.', 503);
  $c = require $path;
  return $c;
}

function pdo(): PDO {
  static $p = null;
  if ($p !== null) return $p;
  $c = cfg();
  if (($c['driver'] ?? 'mysql') === 'sqlite') {
    $p = new PDO('sqlite:' . $c['sqlite_path']);
  } else {
    $p = new PDO('mysql:host=' . ($c['db_host'] ?? 'localhost') . ';dbname=' . $c['db_name'] . ';charset=utf8mb4',
      $c['db_user'], $c['db_pass'], [PDO::ATTR_EMULATE_PREPARES => false]);
  }
  $p->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
  $p->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
  ensure_schema($p);
  return $p;
}

function is_sqlite(): bool { return (cfg()['driver'] ?? 'mysql') === 'sqlite'; }

function ensure_schema(PDO $p): void {
  if (($p->getAttribute(PDO::ATTR_DRIVER_NAME)) === 'sqlite') {
    $p->exec("CREATE TABLE IF NOT EXISTS mibu_docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (col, id))");
    $p->exec("CREATE TABLE IF NOT EXISTS mibu_users (uid TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_login INTEGER)");
    $p->exec("CREATE TABLE IF NOT EXISTS mibu_login_fail (k TEXT PRIMARY KEY, n INTEGER NOT NULL, first_at INTEGER NOT NULL)");
    return;
  }
  static $done = false;
  if ($done) return;
  $done = true;
  $p->exec("CREATE TABLE IF NOT EXISTS mibu_docs (
    col VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    id VARCHAR(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    data LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (col, id)
  ) ENGINE=InnoDB");
  $p->exec("CREATE TABLE IF NOT EXISTS mibu_users (
    uid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    email VARCHAR(190) NOT NULL UNIQUE,
    pass_hash VARCHAR(255) NOT NULL,
    must_change TINYINT NOT NULL DEFAULT 0,
    disabled TINYINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    last_login BIGINT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  $p->exec("CREATE TABLE IF NOT EXISTS mibu_login_fail (
    k VARCHAR(190) NOT NULL PRIMARY KEY,
    n INT NOT NULL,
    first_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}

function now_ms(): int { return (int) floor(microtime(true) * 1000); }

/** Tanggal hari ini zona WIB (UTC+7), format YYYY-MM-DD */
function wib_today(): string { return gmdate('Y-m-d', time() + 7 * 3600); }

function rand_id(int $len = 20): string {
  $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  $o = '';
  for ($i = 0; $i < $len; $i++) $o .= $chars[random_int(0, strlen($chars) - 1)];
  return $o;
}

/** Kata sandi sementara yang mudah dibaca (tanpa huruf/angka yang mirip) */
function temp_password(): string {
  $chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  $o = '';
  for ($i = 0; $i < 10; $i++) $o .= $chars[random_int(0, strlen($chars) - 1)];
  return $o;
}

// ---------- Nilai dokumen ----------
// Peta (map) = stdClass, larik = array PHP, timestamp = {"__ts": ms}, penanda waktu server = {"__sv": "ts"}.

function is_map($v): bool { return $v instanceof stdClass; }
function is_ts($v): bool {
  return $v instanceof stdClass && property_exists($v, '__ts') && count(get_object_vars($v)) === 1 && (is_int($v->__ts) || is_float($v->__ts));
}
function is_sv($v): bool {
  return $v instanceof stdClass && property_exists($v, '__sv') && count(get_object_vars($v)) === 1 && $v->__sv === 'ts';
}

function deep_copy($v) {
  if ($v instanceof stdClass) { $o = new stdClass(); foreach (get_object_vars($v) as $k => $x) $o->$k = deep_copy($x); return $o; }
  if (is_array($v)) return array_map('deep_copy', $v);
  return $v;
}

/** Ganti penanda waktu server dengan waktu permintaan */
function resolve_sv($v, int $now) {
  if (is_sv($v)) { $o = new stdClass(); $o->__ts = $now; return $o; }
  if ($v instanceof stdClass) { $o = new stdClass(); foreach (get_object_vars($v) as $k => $x) $o->$k = resolve_sv($x, $now); return $o; }
  if (is_array($v)) return array_map(fn($x) => resolve_sv($x, $now), $v);
  return $v;
}

function contains_sv($v): bool {
  if (is_sv($v)) return true;
  if ($v instanceof stdClass) { foreach (get_object_vars($v) as $x) if (contains_sv($x)) return true; return false; }
  if (is_array($v)) { foreach ($v as $x) if (contains_sv($x)) return true; }
  return false;
}

/** Kesamaan bernilai ala Firestore (int 1 == float 1.0; peta & larik dibandingkan mendalam) */
function val_eq($a, $b): bool {
  if (is_ts($a) && is_ts($b)) return (float) $a->__ts === (float) $b->__ts;
  if (is_sv($a) || is_sv($b)) return false;
  if ((is_int($a) || is_float($a)) && (is_int($b) || is_float($b))) return (float) $a === (float) $b;
  if ($a instanceof stdClass && $b instanceof stdClass) {
    $va = get_object_vars($a); $vb = get_object_vars($b);
    if (count($va) !== count($vb)) return false;
    foreach ($va as $k => $x) { if (!array_key_exists($k, $vb) || !val_eq($x, $vb[$k])) return false; }
    return true;
  }
  if (is_array($a) && is_array($b)) {
    if (count($a) !== count($b)) return false;
    foreach ($a as $i => $x) if (!val_eq($x, $b[$i])) return false;
    return true;
  }
  return $a === $b;
}

/** Urutan tipe ala Firestore: null < bool < angka < timestamp < string < larik < peta */
function type_rank($v): int {
  if ($v === null) return 0;
  if (is_bool($v)) return 1;
  if (is_int($v) || is_float($v)) return 2;
  if (is_ts($v)) return 3;
  if (is_string($v)) return 4;
  if (is_array($v)) return 6;
  return 7;
}

function val_cmp($a, $b): int {
  $ra = type_rank($a); $rb = type_rank($b);
  if ($ra !== $rb) return $ra <=> $rb;
  switch ($ra) {
    case 0: return 0;
    case 1: return ((int) $a) <=> ((int) $b);
    case 2: return ((float) $a) <=> ((float) $b);
    case 3: return ((float) $a->__ts) <=> ((float) $b->__ts);
    case 4: return strcmp($a, $b) <=> 0;
    case 6:
      $n = min(count($a), count($b));
      for ($i = 0; $i < $n; $i++) { $c = val_cmp($a[$i], $b[$i]); if ($c !== 0) return $c; }
      return count($a) <=> count($b);
    default: return strcmp(json_encode($a), json_encode($b)) <=> 0;
  }
}

/** Ambil nilai pada jalur field "a.b.c"; [false, null] bila tidak ada */
function get_path($doc, string $path): array {
  $cur = $doc;
  foreach (explode('.', $path) as $k) {
    if (!($cur instanceof stdClass) || !property_exists($cur, $k)) return [false, null];
    $cur = $cur->$k;
  }
  return [true, $cur];
}

function set_path(stdClass $doc, string $path, $val): void {
  $parts = explode('.', $path);
  $cur = $doc;
  foreach (array_slice($parts, 0, -1) as $k) {
    if (!property_exists($cur, $k) || !($cur->$k instanceof stdClass)) $cur->$k = new stdClass();
    $cur = $cur->$k;
  }
  $last = end($parts);
  $cur->$last = $val;
}

/** Gabung mendalam ala set(..., {merge:true}): peta digabung, nilai lain diganti */
function deep_merge(stdClass $base, stdClass $over): stdClass {
  $o = deep_copy($base);
  foreach (get_object_vars($over) as $k => $v) {
    if ($v instanceof stdClass && !is_ts($v) && !is_sv($v) && property_exists($o, $k) && $o->$k instanceof stdClass && !is_ts($o->$k)) {
      $o->$k = deep_merge($o->$k, $v);
    } else {
      $o->$k = deep_copy($v);
    }
  }
  return $o;
}

function json_out($v): string {
  return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
}

function json_in(string $s) {
  $v = json_decode($s, false, 64, JSON_BIGINT_AS_STRING);
  if (json_last_error() !== JSON_ERROR_NONE) throw new ApiError('invalid-argument', 'JSON tidak valid');
  return $v;
}

<?php
// Akun & sesi login (pengganti Firebase Authentication).
declare(strict_types=1);

final class Auth {
  public static function start(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    session_name('MIBUSESS');
    session_set_cookie_params(['lifetime' => 60 * 60 * 24 * 30, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.gc_maxlifetime', (string) (60 * 60 * 24 * 30));
    ini_set('session.use_strict_mode', '1');
    session_start();
  }

  public static function uid(): ?string {
    $uid = $_SESSION['uid'] ?? null;
    if (!is_string($uid)) return null;
    $u = self::byUid($uid);
    if (!$u || (int) $u['disabled'] === 1 || ($_SESSION['ver'] ?? '') !== self::ver($u)) { unset($_SESSION['uid']); return null; }
    return $uid;
  }

  /** Penanda versi kata sandi: sesi lama otomatis keluar bila kata sandi diatur ulang */
  private static function ver(array $u): string { return substr(hash('sha256', $u['pass_hash']), 0, 16); }

  public static function byUid(string $uid): ?array {
    $st = pdo()->prepare('SELECT * FROM mibu_users WHERE uid = ?');
    $st->execute([$uid]);
    return $st->fetch() ?: null;
  }
  public static function byEmail(string $email): ?array {
    $st = pdo()->prepare('SELECT * FROM mibu_users WHERE email = ?');
    $st->execute([self::norm($email)]);
    return $st->fetch() ?: null;
  }
  public static function norm(string $email): string { return mb_strtolower(trim($email)); }

  public static function publicUser(array $u): array {
    return ['uid' => $u['uid'], 'email' => $u['email'], 'mustChange' => (int) $u['must_change'] === 1];
  }

  public static function login(string $email, string $password): array {
    $email = self::norm($email);
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $k = substr(hash('sha256', $email . '|' . $ip), 0, 40);
    $p = pdo();
    $st = $p->prepare('SELECT n, first_at FROM mibu_login_fail WHERE k = ?');
    $st->execute([$k]);
    $f = $st->fetch();
    if ($f && (int) $f['n'] >= 8 && time() - (int) $f['first_at'] < 900) {
      throw new ApiError('auth/too-many-requests', 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.', 429);
    }
    $u = self::byEmail($email);
    if (!$u || (int) $u['disabled'] === 1 || !password_verify($password, $u['pass_hash'])) {
      if ($f && time() - (int) $f['first_at'] < 900) $p->prepare('UPDATE mibu_login_fail SET n = n + 1 WHERE k = ?')->execute([$k]);
      else {
        $p->prepare('DELETE FROM mibu_login_fail WHERE k = ?')->execute([$k]);
        $p->prepare('INSERT INTO mibu_login_fail (k, n, first_at) VALUES (?, 1, ?)')->execute([$k, time()]);
      }
      throw new ApiError('auth/invalid-credential', 'Email atau kata sandi salah.', 401);
    }
    $p->prepare('DELETE FROM mibu_login_fail WHERE k = ?')->execute([$k]);
    if (password_needs_rehash($u['pass_hash'], PASSWORD_DEFAULT)) {
      $u['pass_hash'] = password_hash($password, PASSWORD_DEFAULT);
      $p->prepare('UPDATE mibu_users SET pass_hash = ? WHERE uid = ?')->execute([$u['pass_hash'], $u['uid']]);
    }
    $p->prepare('UPDATE mibu_users SET last_login = ? WHERE uid = ?')->execute([time(), $u['uid']]);
    session_regenerate_id(true);
    $_SESSION['uid'] = $u['uid'];
    $_SESSION['ver'] = self::ver($u);
    return self::publicUser($u);
  }

  public static function logout(): void {
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) session_destroy();
  }

  public static function create(string $email, string $password, bool $mustChange = false, ?string $uid = null): string {
    $email = self::norm($email);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new ApiError('auth/invalid-email', 'Format email tidak valid.');
    if (mb_strlen($password) < 6) throw new ApiError('auth/weak-password', 'Kata sandi minimal 6 karakter.');
    if (self::byEmail($email)) throw new ApiError('auth/email-already-in-use', 'Email sudah terdaftar.');
    $uid = $uid ?? rand_id(28);
    pdo()->prepare('INSERT INTO mibu_users (uid, email, pass_hash, must_change, disabled, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      ->execute([$uid, $email, password_hash($password, PASSWORD_DEFAULT), $mustChange ? 1 : 0, time()]);
    return $uid;
  }

  /** Ganti kata sandi sendiri. Kata sandi lama wajib, kecuali akun sedang wajib ganti (kata sandi sementara). */
  public static function changePassword(string $uid, string $new, ?string $old): array {
    $u = self::byUid($uid);
    if (!$u) throw new ApiError('unauthenticated', 'Silakan masuk kembali.', 401);
    if ((int) $u['must_change'] !== 1 && ($old === null || !password_verify($old, $u['pass_hash']))) {
      throw new ApiError('auth/wrong-password', 'Kata sandi lama salah.', 401);
    }
    if (mb_strlen($new) < 8) throw new ApiError('auth/weak-password', 'Kata sandi baru minimal 8 karakter.');
    if (password_verify($new, $u['pass_hash'])) throw new ApiError('auth/weak-password', 'Gunakan kata sandi yang berbeda dari kata sandi sementara.');
    $hash = password_hash($new, PASSWORD_DEFAULT);
    pdo()->prepare('UPDATE mibu_users SET pass_hash = ?, must_change = 0 WHERE uid = ?')->execute([$hash, $uid]);
    $u['pass_hash'] = $hash; $u['must_change'] = 0;
    session_regenerate_id(true);
    $_SESSION['ver'] = self::ver($u);
    return self::publicUser($u);
  }

  /** Atur ulang kata sandi orang lain → kata sandi sementara (wajib diganti saat masuk). */
  public static function resetFor(Ctx $c, string $email): string {
    $u = self::byEmail($email);
    if (!$u) throw new ApiError('auth/user-not-found', 'Akun dengan email ini belum ada.', 404);
    $targetAdmin = Store::raw('admins', $u['uid']) !== null;
    $ok = $c->isAdmin() || ($c->hasPeran('operator') && !$targetAdmin);
    if (!$ok) throw new ApiError('permission-denied', 'Hanya admin/operator yang dapat mengatur ulang kata sandi.', 403);
    $tmp = temp_password();
    pdo()->prepare('UPDATE mibu_users SET pass_hash = ?, must_change = 1, disabled = 0 WHERE uid = ?')
      ->execute([password_hash($tmp, PASSWORD_DEFAULT), $u['uid']]);
    return $tmp;
  }
}

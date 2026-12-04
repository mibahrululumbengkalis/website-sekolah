<?php
// API MI Bahrul Ulum — satu pintu untuk login dan data (pengganti Firebase).
declare(strict_types=1);
require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/rules.php';
require __DIR__ . '/lib/store.php';
require __DIR__ . '/lib/auth.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

function reply(array $v, int $http = 200): void {
  http_response_code($http);
  echo json_out(['ok' => true] + $v);
  exit;
}

try {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') throw new ApiError('invalid-argument', 'Gunakan POST', 405);
  // Header khusus: peramban tidak mengirimnya lintas situs tanpa izin CORS (yang tidak kami berikan) → mencegah CSRF.
  if (($_SERVER['HTTP_X_MIBU'] ?? '') !== '1') throw new ApiError('permission-denied', 'Permintaan ditolak', 403);
  $body = json_in(file_get_contents('php://input') ?: '{}');
  if (!($body instanceof stdClass)) throw new ApiError('invalid-argument', 'Badan permintaan tidak valid');
  $op = (string) ($body->op ?? '');

  if (str_starts_with($op, 'mig.')) { require __DIR__ . '/lib/migrate.php'; reply(migrate_op($op, $body)); }

  Auth::start();
  $uid = Auth::uid();
  $ctx = new Ctx($uid);
  $s = fn($k) => (string) ($body->$k ?? '');

  switch ($op) {
    case 'auth.me':
      $u = $uid ? Auth::byUid($uid) : null;
      reply(['user' => $u ? Auth::publicUser($u) : null]);

    case 'auth.login':
      reply(['user' => Auth::login($s('email'), $s('password'))]);

    case 'auth.logout':
      Auth::logout();
      reply([]);

    case 'auth.change':
      if (!$uid) throw new ApiError('unauthenticated', 'Silakan masuk terlebih dahulu.', 401);
      reply(['user' => Auth::changePassword($uid, $s('newPassword'), isset($body->oldPassword) ? (string) $body->oldPassword : null)]);

    case 'auth.create':
      if (!$uid || !($ctx->isAdmin() || $ctx->hasPeran('operator'))) throw new ApiError('permission-denied', 'Hanya admin/operator yang dapat membuat akun.', 403);
      reply(['uid' => Auth::create($s('email'), $s('password'))]);

    case 'auth.reset':
      if (!$uid) throw new ApiError('unauthenticated', 'Hubungi admin atau operator madrasah untuk mengatur ulang kata sandi.', 401);
      reply(['tempPassword' => Auth::resetFor($ctx, $s('email'))]);

    case 'db.get':
      $d = Store::get($ctx, $s('col'), $s('id'));
      reply(['exists' => $d !== null, 'data' => $d]);

    case 'db.query':
      $filters = [];
      foreach ((array) ($body->where ?? []) as $w) {
        if (!is_array($w) || count($w) !== 3) throw new ApiError('invalid-argument', 'Filter tidak valid');
        $filters[] = [(string) $w[0], (string) $w[1], $w[2]];
      }
      $orders = [];
      foreach ((array) ($body->orderBy ?? []) as $o) {
        if (!is_array($o)) throw new ApiError('invalid-argument', 'Urutan tidak valid');
        $orders[] = [(string) $o[0], ($o[1] ?? 'asc') === 'desc' ? 'desc' : 'asc'];
      }
      $limit = isset($body->limit) && $body->limit !== null ? (int) $body->limit : null;
      $rows = Store::query($ctx, $s('col'), $filters, $orders, $limit);
      if (!empty($body->count)) reply(['count' => count($rows)]);
      reply(['docs' => array_map(fn($r) => ['id' => $r[0], 'data' => $r[1]], $rows)]);

    case 'db.commit':
      if (!is_array($body->writes ?? null)) throw new ApiError('invalid-argument', 'Daftar operasi tidak valid');
      Store::commit($ctx, $body->writes);
      reply([]);

    default:
      throw new ApiError('invalid-argument', 'Operasi tidak dikenal', 400);
  }
} catch (ApiError $e) {
  http_response_code($e->http);
  echo json_out(['ok' => false, 'code' => $e->codeStr, 'message' => $e->getMessage()]);
} catch (Throwable $e) {
  error_log('[mibu] ' . get_class($e) . ': ' . $e->getMessage() . ' @' . $e->getFile() . ':' . $e->getLine());
  http_response_code(500);
  echo json_out(['ok' => false, 'code' => 'internal', 'message' => 'Terjadi kesalahan di server.']);
}

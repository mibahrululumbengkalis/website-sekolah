<?php
// Impor satu kali dari Firebase. Aktif hanya bila 'migrate_token' diisi di konfigurasi server; kosongkan setelah migrasi.
declare(strict_types=1);

function migrate_op(string $op, stdClass $body): array {
  $tok = (string) (cfg()['migrate_token'] ?? '');
  if (strlen($tok) < 32 || !hash_equals($tok, (string) ($body->token ?? ''))) throw new ApiError('permission-denied', 'Migrasi tidak aktif', 403);

  switch ($op) {
    case 'mig.docs': // {col, docs: [{id, data}]}
      $col = (string) ($body->col ?? '');
      $n = 0;
      pdo()->beginTransaction();
      foreach ((array) ($body->docs ?? []) as $d) {
        if (!($d instanceof stdClass) || !($d->data ?? null) instanceof stdClass) throw new ApiError('invalid-argument', 'Dokumen tidak valid');
        Store::putRaw($col, (string) $d->id, $d->data);
        $n++;
      }
      pdo()->commit();
      return ['written' => $n];

    case 'mig.users': // {users: [{uid, email}]} → akun dengan kata sandi acak, wajib diatur ulang admin/operator
      $made = 0; $skip = 0;
      foreach ((array) ($body->users ?? []) as $u) {
        $uid = (string) ($u->uid ?? ''); $email = (string) ($u->email ?? '');
        if ($uid === '' || $email === '' || Auth::byUid($uid) || Auth::byEmail($email)) { $skip++; continue; }
        Auth::create($email, bin2hex(random_bytes(16)), true, $uid);
        $made++;
      }
      return ['created' => $made, 'skipped' => $skip];

    case 'mig.temppass': // {email} → kata sandi sementara untuk akun pertama (admin)
      $u = Auth::byEmail((string) ($body->email ?? ''));
      if (!$u) throw new ApiError('auth/user-not-found', 'Akun tidak ditemukan', 404);
      $tmp = temp_password();
      pdo()->prepare('UPDATE mibu_users SET pass_hash = ?, must_change = 1 WHERE uid = ?')->execute([password_hash($tmp, PASSWORD_DEFAULT), $u['uid']]);
      return ['tempPassword' => $tmp];

    case 'mig.stats':
      $rows = pdo()->query('SELECT col, COUNT(*) AS n FROM mibu_docs GROUP BY col ORDER BY col')->fetchAll();
      $users = (int) pdo()->query('SELECT COUNT(*) FROM mibu_users')->fetchColumn();
      return ['cols' => $rows, 'users' => $users];
  }
  throw new ApiError('invalid-argument', 'Operasi migrasi tidak dikenal');
}

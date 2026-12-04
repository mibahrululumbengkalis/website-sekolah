<?php
// Penyimpanan dokumen (koleksi/dokumen ala Firestore) di MySQL, dengan pemeriksaan aturan akses.
declare(strict_types=1);

final class Store {
  const MAX_DOC_BYTES = 1048576; // 1 MB per dokumen, sama seperti Firestore

  public static function checkCol(string $col): void {
    if (!preg_match('/^[a-z_]{1,64}$/', $col)) throw new ApiError('invalid-argument', 'Nama koleksi tidak valid');
  }
  public static function checkId(string $id): void {
    if ($id === '' || strlen($id) > 190 || strpos($id, '/') !== false || $id === '.' || $id === '..') throw new ApiError('invalid-argument', 'ID dokumen tidak valid');
  }

  /** Baca dokumen apa adanya (tanpa pemeriksaan aturan) */
  public static function raw(string $col, string $id, bool $lock = false): ?stdClass {
    $sql = 'SELECT data FROM mibu_docs WHERE col = ? AND id = ?' . ($lock && !is_sqlite() ? ' FOR UPDATE' : '');
    $st = pdo()->prepare($sql);
    $st->execute([$col, $id]);
    $r = $st->fetch();
    if (!$r) return null;
    $d = json_in($r['data']);
    return $d instanceof stdClass ? $d : new stdClass();
  }

  public static function get(Ctx $c, string $col, string $id): ?stdClass {
    self::checkCol($col); self::checkId($id);
    $d = self::raw($col, $id);
    $none = fn($cc, $ii) => self::raw($cc, $ii);
    if (!Rules::allowed($c, 'get', $col, $id, $d, null, $none)) throw new ApiError('permission-denied', 'Missing or insufficient permissions.', 403);
    return $d;
  }

  /**
   * Kueri koleksi. $filters: [[field, op, value], ...], $orders: [[field, 'asc'|'desc'], ...]
   * Mengembalikan [ [id, data], ... ]. Ditolak bila ada dokumen hasil yang tidak boleh dibaca pengguna.
   */
  public static function query(Ctx $c, string $col, array $filters, array $orders, ?int $limit): array {
    self::checkCol($col);
    [$sql, $args] = self::prefilter($col, $filters);
    $st = pdo()->prepare($sql);
    $st->execute($args);
    $rows = [];
    $none = fn($cc, $ii) => self::raw($cc, $ii);
    while ($r = $st->fetch()) {
      $d = json_in($r['data']);
      if (!($d instanceof stdClass)) $d = new stdClass();
      if (!self::matches($d, $filters)) continue;
      $skip = false;
      foreach ($orders as [$f]) { [$has] = get_path($d, $f); if (!$has) { $skip = true; break; } }
      if ($skip) continue;
      if (!Rules::allowed($c, 'list', $col, (string) $r['id'], $d, null, $none)) {
        throw new ApiError('permission-denied', 'Missing or insufficient permissions.', 403);
      }
      $rows[] = [(string) $r['id'], $d];
    }
    if ($orders) {
      usort($rows, function ($a, $b) use ($orders) {
        foreach ($orders as [$f, $dir]) {
          [, $va] = get_path($a[1], $f); [, $vb] = get_path($b[1], $f);
          $x = val_cmp($va, $vb);
          if ($x !== 0) return $dir === 'desc' ? -$x : $x;
        }
        return strcmp($a[0], $b[0]);
      });
    }
    if ($limit !== null && $limit >= 0) $rows = array_slice($rows, 0, $limit);
    return $rows;
  }

  /** Saring awal di SQL untuk perbandingan teks pada field tingkat atas (hasil disaring ulang persis di PHP) */
  private static function prefilter(string $col, array $filters): array {
    $sql = 'SELECT id, data FROM mibu_docs WHERE col = ?';
    $args = [$col];
    $ops = ['==' => '=', '<' => '<', '<=' => '<=', '>' => '>', '>=' => '>='];
    foreach ($filters as [$f, $op, $v]) {
      if (!is_string($v) || !isset($ops[$op]) || !preg_match('/^[A-Za-z0-9_]{1,64}$/', $f)) continue;
      $expr = is_sqlite() ? "json_extract(data, '$.$f')" : "JSON_UNQUOTE(JSON_EXTRACT(data, '$.$f')) COLLATE utf8mb4_bin";
      $sql .= " AND $expr {$ops[$op]} ?";
      $args[] = $v;
    }
    return [$sql . ' ORDER BY id', $args];
  }

  public static function matches(stdClass $d, array $filters): bool {
    foreach ($filters as [$f, $op, $v]) {
      [$has, $x] = get_path($d, $f);
      switch ($op) {
        case '==': if (!$has || !val_eq($x, $v)) return false; break;
        case '!=': if (!$has || $x === null || val_eq($x, $v)) return false; break;
        case '<': case '<=': case '>': case '>=':
          if (!$has || type_rank($x) !== type_rank($v)) return false;
          $c = val_cmp($x, $v);
          if (($op === '<' && !($c < 0)) || ($op === '<=' && !($c <= 0)) || ($op === '>' && !($c > 0)) || ($op === '>=' && !($c >= 0))) return false;
          break;
        case 'in':
          if (!$has || !is_array($v)) return false;
          $ok = false; foreach ($v as $y) if (val_eq($x, $y)) { $ok = true; break; }
          if (!$ok) return false; break;
        case 'not-in':
          if (!$has || $x === null || !is_array($v)) return false;
          foreach ($v as $y) if (val_eq($x, $y)) return false;
          break;
        case 'array-contains':
          if (!$has || !is_array($x)) return false;
          $ok = false; foreach ($x as $y) if (val_eq($y, $v)) { $ok = true; break; }
          if (!$ok) return false; break;
        case 'array-contains-any':
          if (!$has || !is_array($x) || !is_array($v)) return false;
          $ok = false; foreach ($x as $y) foreach ($v as $z) if (val_eq($y, $z)) { $ok = true; break 2; }
          if (!$ok) return false; break;
        default: throw new ApiError('invalid-argument', 'Operator kueri tidak dikenal: ' . $op);
      }
    }
    return true;
  }

  /**
   * Tulis beberapa dokumen secara atomik (setDoc/updateDoc/deleteDoc/writeBatch).
   * $writes: [{t: 'set'|'update'|'delete', col, id, data?, merge?}]
   */
  public static function commit(Ctx $c, array $writes): void {
    if (count($writes) > 500) throw new ApiError('invalid-argument', 'Maksimal 500 operasi per batch');
    $p = pdo();
    $p->beginTransaction();
    try {
      $now = now_ms();
      $before = []; $after = []; $plan = [];
      foreach ($writes as $w) {
        if (!($w instanceof stdClass)) throw new ApiError('invalid-argument', 'Operasi tidak valid');
        $t = $w->t ?? ''; $col = (string) ($w->col ?? ''); $id = (string) ($w->id ?? '');
        self::checkCol($col); self::checkId($id);
        $key = $col . '/' . $id;
        if (!array_key_exists($key, $before)) $before[$key] = self::raw($col, $id, true);
        $cur = array_key_exists($key, $after) ? $after[$key] : $before[$key];
        if ($t === 'delete') {
          $new = null;
        } elseif ($t === 'set') {
          $data = $w->data ?? null;
          if (!($data instanceof stdClass)) throw new ApiError('invalid-argument', 'Data harus berupa objek');
          $new = (!empty($w->merge) && $cur !== null) ? deep_merge($cur, $data) : deep_copy($data);
        } elseif ($t === 'update') {
          if ($cur === null) throw new ApiError('not-found', 'No document to update: ' . $key, 404);
          $data = $w->data ?? null;
          if (!($data instanceof stdClass)) throw new ApiError('invalid-argument', 'Data harus berupa objek');
          $new = deep_copy($cur);
          foreach (get_object_vars($data) as $k => $v) set_path($new, (string) $k, deep_copy($v));
        } else {
          throw new ApiError('invalid-argument', 'Jenis operasi tidak dikenal');
        }
        $after[$key] = $new;
        $plan[] = [$t, $col, $id, $cur, $new];
      }
      $afterFn = function (string $col, string $id) use (&$after) {
        $k = $col . '/' . $id;
        return array_key_exists($k, $after) ? $after[$k] : self::raw($col, $id);
      };
      foreach ($plan as [$t, $col, $id, $cur, $new]) {
        $op = $t === 'delete' ? 'delete' : ($cur === null ? 'create' : 'update');
        if (!Rules::allowed($c, $op, $col, $id, $cur, $new, $afterFn)) {
          throw new ApiError('permission-denied', 'Missing or insufficient permissions.', 403);
        }
      }
      $ins = $p->prepare(is_sqlite()
        ? 'INSERT OR REPLACE INTO mibu_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?)'
        : 'INSERT INTO mibu_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)');
      $del = $p->prepare('DELETE FROM mibu_docs WHERE col = ? AND id = ?');
      foreach ($after as $key => $new) {
        [$col, $id] = explode('/', $key, 2);
        if ($new === null) { $del->execute([$col, $id]); continue; }
        $json = json_out(resolve_sv($new, $now));
        if (strlen($json) > self::MAX_DOC_BYTES) throw new ApiError('invalid-argument', 'Dokumen terlalu besar (maks. 1 MB)');
        $ins->execute([$col, $id, $json, $now]);
      }
      $p->commit();
    } catch (Throwable $e) {
      if ($p->inTransaction()) $p->rollBack();
      throw $e;
    }
  }

  /** Tulis langsung tanpa aturan (khusus impor migrasi) */
  public static function putRaw(string $col, string $id, stdClass $data): void {
    self::checkCol($col); self::checkId($id);
    $json = json_out($data);
    $st = pdo()->prepare(is_sqlite()
      ? 'INSERT OR REPLACE INTO mibu_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?)'
      : 'INSERT INTO mibu_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)');
    $st->execute([$col, $id, $json, now_ms()]);
  }
}

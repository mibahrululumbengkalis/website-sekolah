// Panel admin: Jadwal Pelajaran (grid per rombel), Jurnal Mengajar (pantau), Tugas & Asesmen (pantau).
// Kurikulum dan Kegiatan memakai CRUD generik di admin.js.
import { db, collection, doc, setDoc, deleteDoc, serverTimestamp, listCol, getDocs, query, where } from "./firebase.js";
import { $, $$, esc, toast, fmtDate } from "./util.js";
import { cfg } from "./admin-akademik.js";

export const HARI = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const KEY = t => String(t || "").replace(/[^0-9A-Za-z]+/g, "-");
export const slotId = (c, rid, hari, jam) => `${KEY(c.tapel)}_${c.semester}_${rid}_${hari}_${jam}`;
const byNama = (a, b) => String(a.nama || "").localeCompare(String(b.nama || ""), "id", { numeric: true });
const sel = (id, opts, val = "") => `<select id="${id}" style="margin:0;width:auto;min-width:150px">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const csvCell = v => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
const dl = (name, rows) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };
const toMin = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; };

export function pembelajaranTabs(ctx) {
  const { modal, errMsg } = ctx;
  const canEdit = () => (ctx.isAdmin && ctx.isAdmin()) || (ctx.peran && ctx.peran().includes("operator"));
  const logErr = e => { console.error("[err]", (e && (e.code || e.name)) || "error"); toast(errMsg(e), "err"); };

  /* ================= Jadwal Pelajaran ================= */
  async function jadwal(main) {
    const [rombel, mapel, c] = await Promise.all([listCol("rombel"), listCol("mapel"), cfg()]);
    let peg = []; try { peg = await listCol("pegawai"); } catch { /* operator tidak dapat membaca akun pegawai */ }
    const mp = Object.fromEntries(mapel.map(m => [m.id, m.nama])); const rb = Object.fromEntries(rombel.map(r => [r.id, r.nama]));
    const rl = [...rombel].sort(byNama); let rid = rl[0] ? rl[0].id : ""; let extra = 0; let all = [];
    const guruOf = (r, m) => peg.filter(p => p.aktif && (p.ajar || []).includes(r + "|" + m));
    main.innerHTML = `<div class="top"><h1>Jadwal Pelajaran</h1><div class="acts">${sel("jr", rl.map(r => [r.id, r.nama]), rid)}<button class="btn btn-ghost" id="jplus">+ Tambah jam</button><button class="btn btn-ghost" id="jcsv">Unduh CSV</button></div></div>
      <p class="muted small">TP ${esc(c.tapel)} · ${esc(c.semester)}. ${canEdit() ? "Klik sel untuk mengisi/mengubah." : "Hanya lihat."} Guru pengampu mengikuti penugasan di Akun Pegawai.</p><div id="jg"></div>`;
    const load = async () => {
      const s = await getDocs(query(collection(db, "jadwal"), where("tapel", "==", c.tapel), where("semester", "==", c.semester)));
      all = s.docs.map(d => ({ id: d.id, ...d.data() }));
    };
    const draw = () => {
      if (!rid) { $("#jg").innerHTML = `<div class="empty">Belum ada rombel. Buat rombel dulu.</div>`; return; }
      const sl = all.filter(x => x.rombelId === rid); const maxJ = Math.max(8, ...sl.map(x => x.jamKe), extra);
      const at = (h, j) => sl.find(x => x.hari === h && x.jamKe === j);
      const tm = j => { const x = sl.find(y => y.jamKe === j && y.mulai); return x ? `${x.mulai}–${x.selesai || ""}` : ""; };
      let rows = ""; for (let j = 1; j <= maxJ; j++) {
        rows += `<tr><th>Jam ${j}<br><small>${esc(tm(j))}</small></th>${[1, 2, 3, 4, 5, 6].map(h => { const x = at(h, j); const g = x && x.mapelId ? guruOf(rid, x.mapelId).map(p => p.nama).join(", ") : "";
          return `<td><button type="button" class="jd-cell ${x ? "on" : ""}" data-h="${h}" data-j="${j}">${x ? `<b>${esc(x.mapelId ? mp[x.mapelId] || "(mapel dihapus)" : x.ket || "")}</b>${x.mapelId && x.ket ? `<br><small>${esc(x.ket)}</small>` : ""}${g ? `<br><small>${esc(g)}</small>` : ""}${x.mulai ? `<br><small>${esc(x.mulai)}–${esc(x.selesai || "")}</small>` : ""}` : (canEdit() ? "＋" : "")}</button></td>`; }).join("")}</tr>`;
      }
      $("#jg").innerHTML = `<div class="tbl-wrap"><table class="t jd"><thead><tr><th></th>${HARI.slice(1).map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
    };
    await load(); draw();
    $("#jr").onchange = e => { rid = e.target.value; extra = 0; draw(); };
    $("#jplus").onclick = () => { const sl = all.filter(x => x.rombelId === rid); extra = Math.max(8, ...sl.map(x => x.jamKe), extra) + 1; draw(); };
    $("#jcsv").onclick = () => dl(`jadwal-${rb[rid] || ""}.csv`, [["Hari", "Jam ke", "Mulai", "Selesai", "Mapel", "Keterangan"]].concat(all.filter(x => x.rombelId === rid).sort((a, b) => a.hari - b.hari || a.jamKe - b.jamKe).map(x => [HARI[x.hari], x.jamKe, x.mulai, x.selesai, mp[x.mapelId] || "", x.ket || ""])));
    $("#jg").onclick = e => {
      const b = e.target.closest(".jd-cell"); if (!b || !canEdit()) return;
      const h = +b.dataset.h, j = +b.dataset.j; const sl = all.filter(x => x.rombelId === rid); const x = sl.find(y => y.hari === h && y.jamKe === j);
      const jam = sl.find(y => y.jamKe === j && y.mulai) || {};
      const m = modal(`<h3>${HARI[h]} · Jam ke-${j} · ${esc(rb[rid])}</h3><form class="form" id="f-j">
        <label class="f">Mata pelajaran<select name="mapelId"><option value="">— bukan mapel (mis. istirahat) —</option>${[...mapel].sort(byNama).map(y => `<option value="${esc(y.id)}" ${x && x.mapelId === y.id ? "selected" : ""}>${esc(y.nama)}</option>`).join("")}</select></label>
        <label class="f">Keterangan (opsional)<input name="ket" maxlength="60" value="${esc(x ? x.ket || "" : "")}" placeholder="mis. Istirahat, Upacara"></label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="f">Mulai<input type="time" name="mulai" value="${esc(x ? x.mulai || "" : jam.mulai || "")}"></label><label class="f">Selesai<input type="time" name="selesai" value="${esc(x ? x.selesai || "" : jam.selesai || "")}"></label></div>
        <div class="btns">${x ? `<button type="button" class="btn btn-danger" data-del>Hapus</button>` : ""}<button type="button" class="btn btn-ghost" data-x>Batal</button><button class="btn" type="submit">Simpan</button></div></form>`);
      m.querySelector("[data-x]").onclick = () => m.remove();
      const d = m.querySelector("[data-del]"); if (d) d.onclick = async () => { try { await deleteDoc(doc(db, "jadwal", x.id)); m.remove(); toast("Dihapus"); await load(); draw(); } catch (err) { logErr(err); } };
      m.querySelector("#f-j").onsubmit = async ev => {
        ev.preventDefault(); const f = ev.target; const mapelId = f.mapelId.value, ket = f.ket.value.trim(), mulai = f.mulai.value, selesai = f.selesai.value;
        try {
          if (!mapelId && !ket) throw new Error("Pilih mapel atau isi keterangan.");
          if (mulai && selesai && toMin(mulai) >= toMin(selesai)) throw new Error("Jam selesai harus setelah jam mulai.");
          // Peringatan bentrok guru pada hari & jam yang sama di rombel lain
          if (mapelId) {
            const gs = guruOf(rid, mapelId);
            const bentrok = all.filter(y => y.hari === h && y.jamKe === j && y.rombelId !== rid && y.mapelId && gs.some(g => (g.ajar || []).includes(y.rombelId + "|" + y.mapelId)));
            if (bentrok.length && !confirm(`Guru pengampu juga dijadwalkan di ${bentrok.map(y => rb[y.rombelId]).join(", ")} pada jam yang sama. Tetap simpan?`)) return;
          }
          await setDoc(doc(db, "jadwal", slotId(c, rid, h, j)), { tapel: c.tapel, semester: c.semester, rombelId: rid, hari: h, jamKe: j, mulai, selesai, mapelId, ket, updatedAt: serverTimestamp() });
          m.remove(); toast("Jadwal tersimpan"); await load(); draw();
        } catch (err) { if (err && !err.code) toast(err.message, "err"); else logErr(err); }
      };
    };
  }

  /* ================= Jurnal Mengajar (pantau) ================= */
  async function jurnal(main) {
    const [rombel, mapel] = await Promise.all([listCol("rombel"), listCol("mapel")]);
    let peg = []; try { peg = await listCol("pegawai"); } catch { /* */ }
    const mp = Object.fromEntries(mapel.map(m => [m.id, m.nama])), rb = Object.fromEntries(rombel.map(r => [r.id, r.nama])); const pg = Object.fromEntries(peg.map(p => [p.id, p.nama]));
    const now = new Date(); const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    main.innerHTML = `<div class="top"><h1>Jurnal Mengajar</h1><div class="acts" style="flex-wrap:wrap">${sel("jr", [["", "Semua rombel"], ...[...rombel].sort(byNama).map(r => [r.id, r.nama])])}${sel("jm", [["", "Semua mapel"], ...[...mapel].sort(byNama).map(m => [m.id, m.nama])])}<input type="month" id="jb" value="${ym}" style="margin:0;width:auto"><button class="btn" id="go">Tampilkan</button></div></div><p class="muted small">Jurnal diisi guru dari Portal Guru (tab Jurnal). Di sini hanya dipantau.</p><div id="out"></div>`;
    $("#go").onclick = async () => {
      const out = $("#out"); out.innerHTML = `<div class="loading">Memuat…</div>`;
      try {
        const r = $("#jr").value, m = $("#jm").value, b = $("#jb").value;
        let rows = (await listCol("jurnal")).filter(x => (!r || x.rombelId === r) && (!m || x.mapelId === m) && (!b || String(x.tanggal).startsWith(b))).sort((a, c2) => String(c2.tanggal).localeCompare(String(a.tanggal)));
        out.innerHTML = `<div class="tbl-wrap">${rows.length ? `<table class="t"><thead><tr><th>Tanggal</th><th>Rombel</th><th>Mapel</th><th>Materi</th><th>Kegiatan</th><th>Guru</th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(fmtDate(x.tanggal))}</td><td>${esc(rb[x.rombelId] || "–")}</td><td>${esc(mp[x.mapelId] || "–")}</td><td>${esc(x.materi)}</td><td>${esc(x.kegiatan || "")}</td><td>${esc(pg[x.dicatatOleh] || "–")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty" style="border:0">Belum ada jurnal pada filter ini.</div>`}</div>
          <div class="acts" style="margin-top:14px"><button class="btn btn-ghost" id="csv" ${rows.length ? "" : "disabled"}>Unduh CSV</button></div>`;
        const cs = $("#csv"); if (cs) cs.onclick = () => dl(`jurnal-${b || "semua"}.csv`, [["Tanggal", "Rombel", "Mapel", "Materi", "Kegiatan", "Catatan", "Guru"]].concat(rows.map(x => [x.tanggal, rb[x.rombelId], mp[x.mapelId], x.materi, x.kegiatan, x.catatan, pg[x.dicatatOleh] || ""])));
      } catch (e) { logErr(e); out.innerHTML = ""; }
    };
    $("#go").click();
  }

  /* ================= Tugas & Asesmen (pantau) ================= */
  async function tugas(main) {
    const [rombel, mapel, c] = await Promise.all([listCol("rombel"), listCol("mapel"), cfg()]);
    const mp = Object.fromEntries(mapel.map(m => [m.id, m.nama])), rb = Object.fromEntries(rombel.map(r => [r.id, r.nama]));
    main.innerHTML = `<div class="top"><h1>Tugas &amp; Asesmen</h1><div class="acts" style="flex-wrap:wrap">${sel("tr", [["", "Semua rombel"], ...[...rombel].sort(byNama).map(r => [r.id, r.nama])])}${sel("tj", [["", "Semua jenis"], ...["Tugas", "UH", "UTS", "UAS", "Proyek", "Praktik"].map(x => [x, x])])}<button class="btn" id="go">Tampilkan</button></div></div>
      <p class="muted small">TP ${esc(c.tapel)} · ${esc(c.semester)}. Tugas dan asesmen dibuat guru dari Portal Guru; nilainya diisi di menu Input Nilai.</p><div id="out"></div>`;
    $("#go").onclick = async () => {
      const out = $("#out"); out.innerHTML = `<div class="loading">Memuat…</div>`;
      try {
        const r = $("#tr").value, j = $("#tj").value;
        const rows = (await listCol("tugas")).filter(x => x.tapel === c.tapel && x.semester === c.semester && (!r || x.rombelId === r) && (!j || x.jenis === j)).sort((a, b) => String(b.tenggat).localeCompare(String(a.tenggat)));
        out.innerHTML = `<div class="tbl-wrap">${rows.length ? `<table class="t"><thead><tr><th>Tenggat</th><th>Rombel</th><th>Mapel</th><th>Jenis</th><th>Judul</th>${ctx.isAdmin && ctx.isAdmin() ? "<th></th>" : ""}</tr></thead><tbody>${rows.map(x => `<tr><td>${esc(fmtDate(x.tenggat))}</td><td>${esc(rb[x.rombelId] || "–")}</td><td>${esc(mp[x.mapelId] || "–")}</td><td><span class="pill">${esc(x.jenis)}</span></td><td>${esc(x.judul)}</td>${ctx.isAdmin && ctx.isAdmin() ? `<td><button class="btn btn-danger btn-sm" data-d="${esc(x.id)}">Hapus</button></td>` : ""}</tr>`).join("")}</tbody></table>` : `<div class="empty" style="border:0">Belum ada tugas/asesmen.</div>`}</div>
          <div class="acts" style="margin-top:14px"><button class="btn btn-ghost" id="csv" ${rows.length ? "" : "disabled"}>Unduh CSV</button></div>`;
        const cs = $("#csv"); if (cs) cs.onclick = () => dl("tugas-asesmen.csv", [["Tenggat", "Rombel", "Mapel", "Jenis", "Judul", "Deskripsi"]].concat(rows.map(x => [x.tenggat, rb[x.rombelId], mp[x.mapelId], x.jenis, x.judul, x.deskripsi])));
        out.onclick = async e => { const b = e.target.closest("[data-d]"); if (b && confirm("Hapus tugas ini?")) { try { await deleteDoc(doc(db, "tugas", b.dataset.d)); toast("Dihapus"); $("#go").click(); } catch (err) { logErr(err); } } };
      } catch (e) { logErr(e); out.innerHTML = ""; }
    };
    $("#go").click();
  }

  return { jadwal, jurnal, tugas };
}

// Portal guru & orang tua — Tahap 2: jadwal, jurnal mengajar, tugas & asesmen, kegiatan.
import { db, collection, doc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, serverTimestamp, query, where } from "./firebase.js";
import { $, $$, esc, toast, fmtDate } from "./util.js";

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const wibToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(new Date());
const hariIni = () => new Date(wibToday() + "T12:00:00+07:00").getDay();
const JENIS = ["Tugas", "UH", "UTS", "UAS", "Proyek", "Praktik"];

export function ext(S, h) {
  const { sel, errText } = h;
  const ajar = () => (S.peg.ajar || []).map(x => x.split("|")).filter(([r, m]) => S.rombel[r] && S.mapel[m]);
  const walas = () => (S.peg.walas || []).filter(r => S.rombel[r]);
  const mapelNm = id => S.mapel[id] || "";
  const byRombel = async (col, rid) => (await getDocs(query(collection(db, col), where("rombelId", "==", rid)))).docs.map(d => ({ id: d.id, ...d.data() }));
  const slotsOf = async rids => { const o = []; for (const r of rids) (await byRombel("jadwal", r)).forEach(x => { if (x.tapel === S.c.tapel && x.semester === S.c.semester) o.push(x); }); return o; };
  const kegiatanOf = async rids => {
    const seen = new Map();
    for (const r of ["", ...rids]) { try { (await byRombel("kegiatan", r)).forEach(x => seen.set(x.id, x)); } catch { /* */ } }
    return [...seen.values()].filter(x => (x.tanggalSelesai || x.tanggalMulai) >= wibToday()).sort((a, b) => String(a.tanggalMulai).localeCompare(String(b.tanggalMulai)));
  };
  const kegHTML = l => l.length ? l.slice(0, 8).map(x => `<div class="tg-it"><h4>${esc(x.judul)}</h4><p class="muted small" style="margin:0">${esc(fmtDate(x.tanggalMulai))}${x.tanggalSelesai && x.tanggalSelesai !== x.tanggalMulai ? " – " + esc(fmtDate(x.tanggalSelesai)) : ""} · ${esc(x.kategori || "")}</p>${x.deskripsi ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(x.deskripsi)}</p>` : ""}</div>`).join("") : `<div class="empty">Belum ada kegiatan mendatang.</div>`;
  const hariHTML = (slots, showRombel) => {
    if (!slots.length) return `<div class="empty">Belum ada jadwal untuk TP ${esc(S.c.tapel)} ${esc(S.c.semester)}.</div>`;
    const td = hariIni();
    return [1, 2, 3, 4, 5, 6].map(hr => { const l = slots.filter(x => x.hari === hr).sort((a, b) => a.jamKe - b.jamKe); if (!l.length) return "";
      return `<div class="jd-day gcard ${hr === td ? "today" : ""}"><h4>${HARI[hr]}</h4>${l.map(x => `<div class="jd-it"><span class="tm">Jam ${x.jamKe}${x.mulai ? `<br>${esc(x.mulai)}–${esc(x.selesai || "")}` : ""}</span><span><b>${esc(x.mapelId ? mapelNm(x.mapelId) : x.ket || "")}</b>${showRombel ? ` · ${esc(S.rombel[x.rombelId] || "")}` : ""}${x.mapelId && x.ket ? `<br><small class="muted">${esc(x.ket)}</small>` : ""}</span></div>`).join("")}</div>`; }).join("");
  };

  /* ---------- Jadwal (guru) ---------- */
  async function jadwal(m) {
    const rids = [...new Set([...walas(), ...ajar().map(x => x[0])])];
    m.innerHTML = `<div class="loading">Memuat…</div>`;
    const [slots, keg] = await Promise.all([slotsOf(rids), kegiatanOf(rids)]);
    const mine = new Set(ajar().map(([r, mm]) => r + "|" + mm));
    const views = [["me", "Jadwal saya"], ...walas().map(r => ["k" + r, "Kelas " + S.rombel[r]])]; let cur = "me";
    const draw = () => {
      const sl = cur === "me" ? slots.filter(x => x.mapelId && mine.has(x.rombelId + "|" + x.mapelId)) : slots.filter(x => "k" + x.rombelId === cur);
      m.innerHTML = `<div class="gcard"><h3>Jadwal Pelajaran</h3><div class="gsel">${views.map(([k, l]) => `<button class="btn ${k === cur ? "" : "btn-ghost"} btn-sm" data-v="${esc(k)}">${esc(l)}</button>`).join("")}</div><p class="muted small" style="margin:0">TP ${esc(S.c.tapel)} · ${esc(S.c.semester)}</p></div>${hariHTML(sl, cur === "me")}
        <div class="gcard"><h3>Kegiatan mendatang</h3>${kegHTML(keg)}</div>`;
      $$("[data-v]", m).forEach(b => b.onclick = () => { cur = b.dataset.v; draw(); });
    };
    draw();
  }

  /* ---------- Jurnal mengajar ---------- */
  async function jurnal(m) {
    const a = ajar();
    m.innerHTML = `<div class="gcard"><h3>Jurnal Mengajar</h3><div class="gsel">${sel("jk", a.map(([r, mm]) => [r + "|" + mm, `${mapelNm(mm)} – ${S.rombel[r]}`]))}<input type="date" id="jt" value="${wibToday()}" max="${wibToday()}"><button class="btn" id="go">Tampilkan</button></div></div><div id="out"></div>`;
    $("#go").onclick = async () => {
      const [rid, mid] = $("#jk").value.split("|"), tgl = $("#jt").value; if (!tgl) return toast("Pilih tanggal", "err");
      const out = $("#out"); out.innerHTML = `<div class="loading">Memuat…</div>`;
      try {
        const all = (await getDocs(query(collection(db, "jurnal"), where("rombelId", "==", rid), where("mapelId", "==", mid)))).docs.map(d => ({ id: d.id, ...d.data() }));
        const cur = all.find(x => x.tanggal === tgl) || {}; const rec = all.filter(x => x.tanggal !== tgl).sort((x, y) => String(y.tanggal).localeCompare(String(x.tanggal))).slice(0, 10);
        out.innerHTML = `<div class="gcard"><h3>${esc(fmtDate(tgl))} · ${esc(mapelNm(mid))} · ${esc(S.rombel[rid])}</h3><form class="form" id="jf">
          <label class="f">Materi / topik <span class="req">*</span><input name="materi" maxlength="300" required value="${esc(cur.materi || "")}"></label>
          <label class="f">Kegiatan pembelajaran<textarea name="kegiatan" rows="3" maxlength="600">${esc(cur.kegiatan || "")}</textarea></label>
          <label class="f">Catatan (kendala, tindak lanjut)<input name="catatan" maxlength="300" value="${esc(cur.catatan || "")}"></label>
          <button class="btn btn-lg" type="submit">${cur.materi ? "Perbarui jurnal" : "Simpan jurnal"}</button><div id="jmsg"></div></form></div>
          <div class="gcard"><h3>Jurnal sebelumnya</h3>${rec.length ? rec.map(x => `<div class="jd-it"><span class="tm">${esc(fmtDate(x.tanggal))}</span><span>${esc(x.materi)}</span></div>`).join("") : `<div class="empty">Belum ada jurnal lain.</div>`}</div>`;
        $("#jf").onsubmit = async e => {
          e.preventDefault(); const f = e.target, b = f.querySelector("button[type=submit]"); b.disabled = true;
          try {
            await setDoc(doc(db, "jurnal", `${tgl}_${rid}_${mid}`), { tanggal: tgl, rombelId: rid, mapelId: mid, materi: f.materi.value.trim(), kegiatan: f.kegiatan.value.trim(), catatan: f.catatan.value.trim(), dicatatOleh: S.user.uid, updatedAt: serverTimestamp() });
            toast("Jurnal tersimpan"); $("#go").click();
          } catch (err) { $("#jmsg").innerHTML = `<div class="alert warn">${esc("Gagal menyimpan: " + errText(err))}</div>`; toast(errText(err), "err"); b.disabled = false; }
        };
      } catch (e) { toast(errText(e), "err"); out.innerHTML = ""; }
    };
    if (a.length) $("#go").click();
  }

  /* ---------- Tugas & asesmen (guru) ---------- */
  async function tugas(m) {
    const a = ajar();
    m.innerHTML = `<div class="gcard"><h3>Tugas &amp; Asesmen</h3><div class="gsel">${sel("tk", a.map(([r, mm]) => [r + "|" + mm, `${mapelNm(mm)} – ${S.rombel[r]}`]))}<button class="btn" id="go">Tampilkan</button></div><p class="muted small" style="margin:0">Nilai tugas/asesmen diisi di tab Input Nilai.</p></div><div id="out"></div>`;
    $("#go").onclick = async () => {
      const [rid, mid] = $("#tk").value.split("|"); const out = $("#out"); out.innerHTML = `<div class="loading">Memuat…</div>`;
      try {
        const l = (await getDocs(query(collection(db, "tugas"), where("rombelId", "==", rid), where("mapelId", "==", mid)))).docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.tapel === S.c.tapel && x.semester === S.c.semester).sort((x, y) => String(y.tenggat).localeCompare(String(x.tenggat)));
        let edit = null;
        const draw = () => {
          out.innerHTML = `<div class="gcard"><h3>${edit ? "Ubah" : "Tambah"} tugas / asesmen</h3><form class="form" id="tf">
            <label class="f">Judul <span class="req">*</span><input name="judul" maxlength="150" required value="${esc(edit ? edit.judul : "")}"></label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="f">Jenis<select name="jenis">${JENIS.map(j => `<option ${edit && edit.jenis === j ? "selected" : ""}>${j}</option>`).join("")}</select></label><label class="f">Tenggat / tanggal <span class="req">*</span><input type="date" name="tenggat" required value="${esc(edit ? edit.tenggat : wibToday())}"></label></div>
            <label class="f">Keterangan<textarea name="deskripsi" rows="3" maxlength="1000">${esc(edit ? edit.deskripsi || "" : "")}</textarea></label>
            <div class="gsel"><button class="btn" type="submit">${edit ? "Simpan perubahan" : "Tambah"}</button>${edit ? `<button class="btn btn-ghost" type="button" id="tc">Batal</button>` : ""}</div><div id="tmsg"></div></form></div>
            <div class="gcard"><h3>Daftar (${l.length})</h3>${l.length ? l.map(x => { const late = x.tenggat < wibToday(); return `<div class="tg-it ${late ? "" : ""}"><h4>${esc(x.judul)} <span class="pill">${esc(x.jenis)}</span></h4><p class="muted small" style="margin:0">Tenggat ${esc(fmtDate(x.tenggat))}${late ? " · lewat" : ""}</p>${x.deskripsi ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(x.deskripsi)}</p>` : ""}<div class="gsel" style="margin:8px 0 0"><button class="btn btn-ghost btn-sm" data-e="${esc(x.id)}">Ubah</button><button class="btn btn-ghost btn-sm" data-n="1">Isi nilai →</button><button class="btn btn-danger btn-sm" data-d="${esc(x.id)}">Hapus</button></div></div>`; }).join("") : `<div class="empty">Belum ada tugas/asesmen.</div>`}</div>`;
          const tc = $("#tc"); if (tc) tc.onclick = () => { edit = null; draw(); };
          $("#tf").onsubmit = async e => {
            e.preventDefault(); const f = e.target, b = f.querySelector("button[type=submit]"); b.disabled = true;
            const d = { tapel: S.c.tapel, semester: S.c.semester, rombelId: rid, mapelId: mid, judul: f.judul.value.trim(), jenis: f.jenis.value, tenggat: f.tenggat.value, deskripsi: f.deskripsi.value.trim(), guruUid: S.user.uid };
            try { if (edit) await updateDoc(doc(db, "tugas", edit.id), { ...d, updatedAt: serverTimestamp() }); else await addDoc(collection(db, "tugas"), { ...d, createdAt: serverTimestamp() }); toast("Tersimpan"); $("#go").click(); }
            catch (err) { $("#tmsg").innerHTML = `<div class="alert warn">${esc("Gagal menyimpan: " + errText(err))}</div>`; b.disabled = false; }
          };
          out.onclick = async e => {
            const be = e.target.closest("[data-e]"), bd = e.target.closest("[data-d]"), bn = e.target.closest("[data-n]");
            if (be) { edit = l.find(x => x.id === be.dataset.e); draw(); out.scrollIntoView(); }
            if (bn) { S.tab = "nilai"; h.frame(); }
            if (bd && confirm("Hapus tugas ini?")) { try { await deleteDoc(doc(db, "tugas", bd.dataset.d)); toast("Dihapus"); $("#go").click(); } catch (err) { toast(errText(err), "err"); } }
          };
        };
        draw();
      } catch (e) { toast(errText(e), "err"); out.innerHTML = ""; }
    };
    if (a.length) $("#go").click();
  }

  /* ---------- Orang tua: jadwal & tugas anak ---------- */
  async function wjt(m) {
    m.innerHTML = `<div class="loading">Memuat…</div>`;
    const rids = [...new Set(S.anak.map(a => a.rombelId).filter(Boolean))];
    if (!rids.length) { m.innerHTML = `<div class="gcard"><div class="empty">Anak belum ditempatkan di rombel.</div></div>`; return; }
    const slots = await slotsOf(rids);
    const tg = []; for (const r of rids) (await byRombel("tugas", r)).forEach(x => { if (x.tapel === S.c.tapel && x.semester === S.c.semester) tg.push(x); });
    const up = tg.sort((a, b) => String(a.tenggat).localeCompare(String(b.tenggat))); const t0 = wibToday();
    m.innerHTML = rids.map(r => { const anak = S.anak.filter(a => a.rombelId === r).map(a => a.nama).join(", ");
      return `<div class="gcard"><h3>Kelas ${esc(S.rombel[r] || "")}</h3><p class="muted small" style="margin:0">${esc(anak)} · TP ${esc(S.c.tapel)} ${esc(S.c.semester)}</p></div>${hariHTML(slots.filter(x => x.rombelId === r), false)}
      <div class="gcard"><h3>Tugas &amp; asesmen</h3>${up.filter(x => x.rombelId === r).length ? up.filter(x => x.rombelId === r).map(x => `<div class="tg-it ${x.tenggat < t0 ? "" : ""}"><h4>${esc(x.judul)} <span class="pill">${esc(x.jenis)}</span></h4><p class="muted small" style="margin:0">${esc(mapelNm(x.mapelId))} · tenggat ${esc(fmtDate(x.tenggat))}${x.tenggat < t0 ? " · lewat" : ""}</p>${x.deskripsi ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(x.deskripsi)}</p>` : ""}</div>`).join("") : `<div class="empty">Belum ada tugas.</div>`}</div>`; }).join("");
  }

  const kegiatanWali = async () => kegHTML(await kegiatanOf([...new Set([...(S.wali.rombelAkses || []), ...S.anak.map(a => a.rombelId).filter(Boolean)])]));
  return { jadwal, jurnal, tugas, wjt, kegiatanWali };
}

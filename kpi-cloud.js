/* KPI Driver: penyimpanan bersama dengan Firebase (login Google + Cloud Firestore).
   Dipakai oleh index.html, dashboard.html, dan import.html.
   Konfigurasi di bawah bersifat publik. Keamanan data dijaga oleh aturan di firestore.rules. */
(function () {
  'use strict';
  const FB = {
    apiKey: 'AIzaSyBFdyrzeXTFSUT1_94dRz9_No6EHWdMyQ4',
    authDomain: 'kpi-driver-23b31.firebaseapp.com',
    projectId: 'kpi-driver-23b31',
    storageBucket: 'kpi-driver-23b31.firebasestorage.app',
    messagingSenderId: '11078701068',
    appId: '1:11078701068:web:29a326fffc9a91bf275e29'
  };
  const ROLES = ['admin', 'pengisi', 'pelihat'];
  const DEFP = [
    { id: 'absen', name: 'Absen', desc: '100% on time', w: 15 },
    { id: 'insiden', name: 'Insiden', desc: '0% insiden', w: 40 },
    { id: 'attitude', name: 'Attitude', desc: 'Penilaian internal bulanan', w: 10 },
    { id: 'service', name: 'Service excellent', desc: 'Penilaian user ke driver', w: 15 },
    { id: 'admin', name: 'Administrasi', desc: 'Catatan administrasi harian', w: 10 },
    { id: 'mobil', name: 'Perawatan mobil', desc: 'Penilaian user ke kendaraan', w: 10 }
  ];
  const K = { years: [], user: null, role: null };
  let db = null, auth = null, started = false;

  const lk = y => 'kpi-driver-' + y;
  const lread = y => { try { const d = JSON.parse(localStorage.getItem(lk(y))); return d && d.drivers && d.params && d.data ? d : null; } catch (e) { return null; } };
  const lwrite = (y, ds) => { try { localStorage.setItem(lk(y), JSON.stringify(ds)); } catch (e) { /* penyimpanan browser tidak tersedia */ } };
  const TS = () => firebase.firestore.FieldValue.serverTimestamp();
  const enc = encodeURIComponent;
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const need = () => { if (!K.user) throw new Error('Belum login.'); };
  const who = () => K.user.email;
  const cfgOf = ds => ({ drivers: ds.drivers, params: ds.params.map(p => ({ id: p.id, name: p.name, desc: p.desc || '', w: +p.w })), updatedAt: TS(), updatedBy: who() });

  function errText(e) {
    const c = (e && e.code) || '';
    if (c === 'permission-denied' || c === 'firestore/permission-denied') return 'Anda tidak punya izin untuk tindakan ini.';
    if (c === 'unavailable' || c === 'firestore/unavailable') return 'Tidak ada koneksi ke server. Periksa internet lalu coba lagi.';
    return (e && e.message) || String(e);
  }

  /* ---------- tampilan: layar login, toast, lencana pengguna ---------- */
  const CSS = '#kpi-ov{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;background:var(--bg,#f2f3ee);color:var(--ink,#1f2620);font:16px/1.5 var(--b,system-ui,sans-serif)}#kpi-ov[hidden]{display:none}' +
    '.kpi-card{max-width:430px;width:100%;background:var(--surface,#fff);border:1px solid var(--line,#d9dccf);border-radius:12px;padding:26px;text-align:center}' +
    '.kpi-card h2{margin:0 0 8px;font:700 24px var(--h,system-ui,sans-serif)}.kpi-card p{margin:0 0 14px}' +
    '.kpi-btn{background:var(--brand,#3f4a3c);color:var(--brand-ink,#f2f3ee);border:0;border-radius:6px;padding:11px 18px;cursor:pointer;font:600 15px var(--b,system-ui,sans-serif);margin:3px}' +
    '.kpi-btn.alt{background:none;color:inherit;border:1px solid var(--line,#d9dccf)}.kpi-note{color:var(--mute,#667064);font-size:14px}.kpi-bad{color:#b3402e;font-size:14px}' +
    '.kpi-badge{display:inline-flex;gap:6px;align-items:center;font-size:13px}.kpi-badge>span{opacity:.85}' +
    '.kpi-toast{position:fixed;left:50%;top:calc(14px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:10000;max-width:92vw;background:#1f2620;color:#f2f3ee;padding:10px 16px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.3)}.kpi-toast.bad{background:#8f2a1a}';

  function overlay(h) {
    let o = document.getElementById('kpi-ov');
    if (!o) { o = document.createElement('div'); o.id = 'kpi-ov'; document.body.appendChild(o); }
    o.innerHTML = '<div class="kpi-card">' + h + '</div>'; o.hidden = false; return o;
  }
  const hideOv = () => { const o = document.getElementById('kpi-ov'); if (o) o.hidden = true; };
  const card = (t, p, extra) => '<h2>' + t + '</h2><p>' + p + '</p>' + (extra || '');

  K.toast = (m, bad) => {
    const t = document.createElement('div'); t.className = 'kpi-toast' + (bad ? ' bad' : ''); t.setAttribute('role', 'status'); t.textContent = m;
    document.body.appendChild(t); setTimeout(() => t.remove(), bad ? 6500 : 2200);
  };
  K.fail = e => { K.toast('Gagal: ' + errText(e), true); if (window.console) console.error(e); };
  K.run = p => Promise.resolve(p).then(() => { K.toast('Tersimpan di server'); }, K.fail);

  function signOutAndReload() { auth.signOut().then(() => location.reload()); }

  function badge() {
    const t = document.querySelector('.tools'); if (!t) return;
    const w = document.createElement('span'); w.className = 'kpi-badge';
    w.innerHTML = '<span title="' + esc(K.user.email) + '">Peran: ' + esc(K.role) + '</span><button type="button" id="kpi-rf">Segarkan</button><button type="button" id="kpi-out">Keluar</button>';
    t.prepend(w);
    document.getElementById('kpi-out').onclick = signOutAndReload;
    document.getElementById('kpi-rf').onclick = () => { if (K.onRefresh) Promise.resolve(K.onRefresh()).then(() => K.toast('Data diperbarui'), K.fail); else location.reload(); };
  }

  /* ---------- login dan peran ---------- */
  K.gate = function (opt, cb) {
    opt = opt || {};
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    if (typeof firebase === 'undefined') { overlay(card('Firebase gagal dimuat', 'Periksa koneksi internet lalu muat ulang halaman.')); return; }
    try { if (!db) { firebase.initializeApp(FB); auth = firebase.auth(); db = firebase.firestore(); } }
    catch (e) { overlay(card('Gagal memulai', esc(errText(e)))); return; }
    overlay(card('Memuat…', 'Memeriksa status login.'));
    auth.onAuthStateChanged(async u => {
      if (started) return;
      if (!u) {
        overlay(card('KPI Driver', 'Masuk dengan akun Google yang sudah didaftarkan oleh admin.',
          '<button class="kpi-btn" id="kpi-in" type="button">Masuk dengan Google</button><p class="kpi-bad" id="kpi-msg"></p>'));
        document.getElementById('kpi-in').onclick = () => {
          auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(e => {
            const c = e && e.code, m = c === 'auth/popup-blocked' ? 'Popup diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.'
              : c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request' ? 'Jendela login ditutup sebelum selesai.'
              : c === 'auth/unauthorized-domain' ? 'Alamat situs ini belum diizinkan di Firebase (Authentication, Settings, Authorized domains).'
              : errText(e);
            document.getElementById('kpi-msg').textContent = m;
          });
        };
        return;
      }
      K.user = u;
      try { const s = await db.doc('staff/' + u.email.toLowerCase()).get(); K.role = s.exists ? s.data().role : null; }
      catch (e) { overlay(card('Gagal membaca hak akses', esc(errText(e)), '<button class="kpi-btn" onclick="location.reload()">Coba lagi</button><button class="kpi-btn alt" id="kpi-so" type="button">Keluar</button>')); document.getElementById('kpi-so').onclick = signOutAndReload; return; }
      if (!ROLES.includes(K.role)) {
        overlay(card('Akun belum terdaftar', 'Akun <b>' + esc(u.email) + '</b> belum punya akses. Minta admin menambahkan email ini, lalu muat ulang halaman.',
          '<button class="kpi-btn" onclick="location.reload()">Muat ulang</button><button class="kpi-btn alt" id="kpi-so" type="button">Ganti akun</button>'));
        document.getElementById('kpi-so').onclick = signOutAndReload; return;
      }
      if (opt.roles && !opt.roles.includes(K.role)) {
        const to = opt.redirect && opt.redirect[K.role];
        if (to) { location.replace(to); return; }
        overlay(card('Halaman tidak tersedia', 'Peran Anda (' + esc(K.role) + ') tidak bisa membuka halaman ini.', '<button class="kpi-btn alt" id="kpi-so" type="button">Keluar</button>'));
        document.getElementById('kpi-so').onclick = signOutAndReload; return;
      }
      started = true; hideOv(); badge();
      try { await cb(); } catch (e) { K.fail(e); }
    });
  };

  /* ---------- baca: server -> cache browser ---------- */
  K.loadYears = async () => {
    const s = await db.collection('years').get();
    K.years = s.docs.map(d => +d.id).filter(n => n >= 2000).sort((a, b) => a - b);
    return K.years;
  };
  // Hanya menimpa cache bila tahun itu sudah ada di server. Data yang baru ada di browser tidak disentuh.
  K.hydrate = async y => {
    const yr = await db.doc('years/' + y).get(); if (!yr.exists) return false;
    const c = yr.data(), s = await db.collection('years/' + y + '/scores').get(), data = {};
    s.forEach(d => { const x = d.data(), n = x.driver || decodeURIComponent(d.id), m = x.m || {}; Object.keys(m).forEach(k => { data[n + '|' + k] = m[k]; }); });
    lwrite(y, { drivers: c.drivers || [], params: c.params && c.params.length ? c.params : DEFP, data });
    return true;
  };
  K.sync = async which => {
    await K.loadYears();
    const ys = which == null ? K.years : K.years.includes(which) ? [which] : [];
    await Promise.all(ys.map(K.hydrate));
  };

  /* ---------- tulis: browser -> server ---------- */
  K.putScore = (y, d, m, vals) => {
    need();
    return db.doc('years/' + y + '/scores/' + enc(d)).set({ driver: d, m: { [m]: vals }, updatedAt: TS(), updatedBy: who() },
      { mergeFields: ['driver', 'm.' + m, 'updatedAt', 'updatedBy'] });
  };
  K.putConfig = (y, ds) => { need(); return db.doc('years/' + y).set(cfgOf(ds)); };
  K.removeDriver = async (y, d, ds) => { need(); await db.doc('years/' + y + '/scores/' + enc(d)).delete(); await K.putConfig(y, ds); };
  K.pushAll = async (y, ds, o) => {
    need(); o = o || {};
    const b = db.batch(), by = {};
    b.set(db.doc('years/' + y), cfgOf(ds));
    Object.keys(ds.data).forEach(k => { const i = k.lastIndexOf('|'), n = k.slice(0, i), m = k.slice(i + 1); (by[n] = by[n] || {})[m] = ds.data[k]; });
    if (o.replace) {
      const old = await db.collection('years/' + y + '/scores').get();
      old.forEach(d => { const n = d.data().driver || decodeURIComponent(d.id); if (!by[n]) b.delete(d.ref); });
    }
    Object.keys(by).forEach(n => {
      const ref = db.doc('years/' + y + '/scores/' + enc(n)), data = { driver: n, m: by[n], updatedAt: TS(), updatedBy: who() };
      if (o.replace) b.set(ref, data); else b.set(ref, data, { merge: true });
    });
    await b.commit();
    if (K.years.indexOf(+y) < 0) K.years = K.years.concat([+y]).sort((a, c) => a - c);
  };
  K.localOnly = () => {
    const r = [];
    try {
      Object.keys(localStorage).forEach(k => {
        const m = /^kpi-driver-(\d{4})$/.exec(k); if (!m) return;
        const y = +m[1]; if (K.years.indexOf(y) >= 0) return;
        const d = lread(y), n = d ? Object.keys(d.data).length : 0; if (n) r.push({ y, n });
      });
    } catch (e) { /* abaikan */ }
    return r.sort((a, b) => a.y - b.y);
  };

  /* ---------- pengguna dan peran (admin) ---------- */
  K.listStaff = async () => (await db.collection('staff').get()).docs.map(d => Object.assign({ email: d.id }, d.data())).sort((a, b) => a.email.localeCompare(b.email));
  K.setStaff = (email, role) => { need(); return db.doc('staff/' + email.trim().toLowerCase()).set({ role, updatedAt: TS(), updatedBy: who() }); };
  K.delStaff = email => { need(); return db.doc('staff/' + email.trim().toLowerCase()).delete(); };

  window.KPI = K;
})();

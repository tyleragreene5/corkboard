/* Corkboard ↔ PocketBase adapter.
   Corkboard was written against a small storage API (db, assets, user). This file provides that
   same API on top of PocketBase, so the app itself barely changes. It also shows the sign-in
   screen and keeps the session alive.

   Each Corkboard document is stored as one record: its id is Corkboard's own id, `owner` is the
   signed-in person, `board` is copied out for items and comments, and `data` holds the document. */
(function () {
  "use strict";
  const pb = new PocketBase(window.location.origin);
  pb.autoCancellation(false);
  window.CORKBOARD_PB = pb;
  window.CORKBOARD_STANDALONE = true;
  window.CORKBOARD_MAX_BYTES = 4 * 1024 * 1024 * 1024;

  const me = () => pb.authStore.record && pb.authStore.record.id;
  const COLLS = new Set(["boards", "items", "templates", "comments"]);
  const WITH_BOARD = new Set(["items", "comments"]);
  const isMissing = e => e && e.status === 404;

  /* ---------- sign-in ---------- */
  let signedIn;
  const ready = new Promise(r => { signedIn = r; });

  function loginScreen(msg) {
    let el = document.getElementById("pb-login");
    if (!el) {
      el = document.createElement("div");
      el.id = "pb-login";
      el.innerHTML =
        '<form class="pb-card" novalidate>' +
        '<h1>Corkboard</h1><p class="pb-sub">Sign in to open your boards.</p>' +
        '<label>Email<input type="email" name="email" autocomplete="username" required></label>' +
        '<label>Password<input type="password" name="password" autocomplete="current-password" required></label>' +
        '<p class="pb-err" role="alert"></p>' +
        '<button type="submit">Sign in</button>' +
        '</form>';
      const st = document.createElement("style");
      st.textContent =
        "#pb-login{position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:20px;background:var(--bg,#E9ECEF);font:15px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink,#1d2126)}" +
        "#pb-login .pb-card{width:min(360px,100%);background:var(--card,#fff);border-radius:14px;padding:28px 24px;box-shadow:0 10px 40px rgba(0,0,0,.12);display:grid;gap:12px}" +
        "#pb-login h1{margin:0;font-size:22px}#pb-login .pb-sub{margin:0 0 6px;opacity:.7}" +
        "#pb-login label{display:grid;gap:5px;font-size:13px;font-weight:600}" +
        "#pb-login input{font:inherit;font-weight:400;padding:10px 12px;border:1px solid rgba(0,0,0,.18);border-radius:8px;background:transparent;color:inherit}" +
        "#pb-login button{font:inherit;font-weight:600;padding:11px;border:0;border-radius:8px;background:var(--accent,#D07A1E);color:#fff;cursor:pointer;margin-top:4px}" +
        "#pb-login button:disabled{opacity:.6;cursor:default}#pb-login .pb-err{margin:0;min-height:1.2em;color:#b3261e;font-size:13px}";
      el.prepend(st);
      document.body.append(el);
      const f = el.querySelector("form");
      f.addEventListener("submit", async ev => {
        ev.preventDefault();
        const email = f.email.value.trim(), pass = f.password.value;
        const err = f.querySelector(".pb-err"), btn = f.querySelector("button");
        if (!email || !pass) { err.textContent = "Enter your email and password."; return; }
        btn.disabled = true; err.textContent = "";
        try {
          await pb.collection("users").authWithPassword(email, pass);
          el.remove(); signedIn();
        } catch (e) {
          err.textContent = e && e.status === 400 ? "That email and password don't match an account." : "Couldn't reach the server. Check your connection, then try again.";
          btn.disabled = false;
        }
      });
    }
    if (msg) el.querySelector(".pb-err").textContent = msg;
    setTimeout(() => el.querySelector("input[name=email]").focus());
  }

  async function startSession() {
    if (pb.authStore.isValid) {
      try { await pb.collection("users").authRefresh(); signedIn(); return; }
      catch (e) {
        // Offline or server down: keep the saved sign-in and let the app show its own connection message.
        if (!e || !e.status) { signedIn(); return; }
        pb.authStore.clear();
      }
    }
    loginScreen();
  }
  // Refresh the sign-in now and then, so it doesn't expire while the app stays open.
  setInterval(() => { if (pb.authStore.isValid) pb.collection("users").authRefresh().catch(() => {}); }, 6 * 60 * 60 * 1000);

  window.CORKBOARD_ACCOUNT = {
    email: () => (pb.authStore.record && pb.authStore.record.email) || "",
    signOut: () => { pb.authStore.clear(); window.location.reload(); },
  };

  /* ---------- live collections ---------- */
  // One cache per collection: Corkboard id -> document. Watchers get the whole list on every change,
  // the way the original storage worked.
  const live = {};
  function coll(c) {
    if (!live[c]) live[c] = { docs: new Map(), known: new Set(), subs: new Set(), errs: new Set(), started: false, loaded: false, queue: new Map() };
    return live[c];
  }
  function emit(c) {
    const L = coll(c);
    if (!L.loaded) return;
    const snap = { docs: [...L.docs].map(([id, d]) => ({ id, exists: true, data: () => ({ ...d }) })) };
    L.subs.forEach(cb => { try { cb(snap); } catch (e) { console.error(e); } });
  }
  async function loadAll(c) {
    const L = coll(c);
    const rows = await pb.collection(c).getFullList({ batch: 500, fields: "id,data" });
    const m = new Map();
    for (const r of rows) m.set(r.id, r.data || {});
    L.known = new Set(m.keys());
    // Keep local writes that haven't reached the server yet.
    for (const [id, q] of L.queue) {
      if (!q.pending) continue;
      if (L.docs.has(id)) m.set(id, L.docs.get(id)); else m.delete(id);
    }
    L.docs = m; L.loaded = true; emit(c);
  }
  async function startColl(c) {
    const L = coll(c);
    if (L.started) return;
    L.started = true;
    try {
      await pb.collection(c).subscribe("*", e => {
        const id = e.record.id, q = L.queue.get(id);
        if (q && q.pending) return; // our own write is still on its way; it wins
        if (e.action === "delete") { L.docs.delete(id); L.known.delete(id); } else { L.docs.set(id, e.record.data || {}); L.known.add(id); }
        emit(c);
      });
      await loadAll(c);
    } catch (e) {
      L.started = false;
      L.errs.forEach(f => f(e));
    }
  }
  // After the connection drops (sleep, Wi-Fi change, phone in a pocket), reload everything once it's back.
  let connectedOnce = false;
  pb.realtime.subscribe("PB_CONNECT", () => {
    if (!connectedOnce) { connectedOnce = true; return; }
    for (const c of Object.keys(live)) if (live[c].started) loadAll(c).catch(() => {});
  }).catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    for (const c of Object.keys(live)) if (live[c].loaded) loadAll(c).catch(() => {});
  });

  // Writes to one record go out one at a time, in order, so a slow request can't undo a newer one.
  function enqueue(c, id, job) {
    const L = coll(c);
    let q = L.queue.get(id);
    if (!q) { q = { chain: Promise.resolve(), pending: 0 }; L.queue.set(id, q); }
    q.pending++;
    const run = q.chain.then(job);
    q.chain = run.catch(() => {}).then(() => { if (--q.pending === 0) L.queue.delete(id); });
    return run;
  }
  function body(c, data) {
    const b = { data };
    if (WITH_BOARD.has(c)) b.board = data && data.board ? String(data.board) : "";
    return b;
  }
  // Create records this device hasn't seen on the server yet, update the rest; fall back to the other on a mismatch.
  async function upsert(c, id, data) {
    const L = coll(c), create = () => pb.collection(c).create({ id, owner: me(), ...body(c, data) }), update = () => pb.collection(c).update(id, body(c, data));
    let r;
    if (L.known.has(id)) {
      try { r = await update(); } catch (e) { if (!isMissing(e)) throw e; r = await create(); }
    } else {
      try { r = await create(); } catch (e) { if (!e || e.status !== 400) throw e; r = await update(); }
    }
    L.known.add(id);
    return r;
  }
  function docRef(c, id) {
    const L = coll(c);
    return {
      set(d) {
        const data = { ...d };
        L.docs.set(id, data); emit(c);
        return enqueue(c, id, () => upsert(c, id, data)).then(() => {});
      },
      update(patch) {
        const data = { ...(L.docs.get(id) || {}), ...patch };
        L.docs.set(id, data); emit(c);
        // Each write sends the whole document as it stands when it leaves, so queued patches combine.
        return enqueue(c, id, () => upsert(c, id, L.docs.get(id) || data)).then(() => {});
      },
      delete() {
        L.docs.delete(id); emit(c);
        return enqueue(c, id, () => pb.collection(c).delete(id).then(() => L.known.delete(id), e => { if (!isMissing(e)) throw e; L.known.delete(id); })).then(() => {});
      },
    };
  }

  /* Read markers live at "data/users/<id>/reads" in Corkboard; here they're one "reads" record per person. */
  function readsRef() {
    const id = me();
    return {
      set(d) {
        return enqueue("reads", id, () =>
          pb.collection("reads").update(id, { data: d }).catch(e => {
            if (!isMissing(e)) throw e;
            return pb.collection("reads").create({ id, owner: id, data: d });
          })).then(() => {});
      },
      onSnapshot(cb) {
        const push = d => cb({ exists: !!d, data: () => d || {} });
        pb.collection("reads").getOne(id).then(r => push(r.data), () => push(null));
        let un = null;
        pb.collection("reads").subscribe(id, e => push(e.action === "delete" ? null : e.record.data)).then(f => { un = f; }, () => {});
        return () => un && un();
      },
    };
  }

  const db = {
    doc(path) {
      const parts = String(path).split("/");
      if (parts[0] === "data" && parts[1] === "users" && parts[3] === "reads") return readsRef();
      if (parts.length !== 2 || !COLLS.has(parts[0])) throw new Error("Unknown document path: " + path);
      return docRef(parts[0], parts[1]);
    },
    collection(c) {
      if (!COLLS.has(c)) throw new Error("Unknown collection: " + c);
      return {
        onSnapshot(cb, err) {
          const L = coll(c);
          L.subs.add(cb); if (err) L.errs.add(err);
          if (L.loaded) setTimeout(() => cb({ docs: [...L.docs].map(([id, d]) => ({ id, exists: true, data: () => ({ ...d }) })) }));
          startColl(c);
          return () => { L.subs.delete(cb); if (err) L.errs.delete(err); };
        },
      };
    },
  };

  /* ---------- uploads ---------- */
  const fileURL = rec => "/api/files/" + rec.collectionId + "/" + rec.id + "/" + encodeURIComponent(rec.file);
  const assets = {
    async upload(file, name) {
      const fd = new FormData();
      fd.append("owner", me());
      fd.append("name", name || file.name || "file");
      fd.append("file", file, name || file.name || "file");
      const rec = await pb.collection("uploads").create(fd);
      return { id: rec.id, url: fileURL(rec), sizeBytes: file.size, contentType: file.type || "" };
    },
    async remove(id) {
      try { await pb.collection("uploads").delete(id); } catch (e) { if (!(e && e.status === 404)) throw e; }
    },
    async list() {
      const rs = await pb.collection("uploads").getFullList({ fields: "id,created", batch: 500 });
      return rs.map(r => ({ id: r.id, created: Date.parse(String(r.created).replace(" ", "T")) || 0 }));
    },
  };

  /* ---------- the signed-in person ---------- */
  const user = {
    id: async () => me(),
    isOwner: async () => true,
    async profiles(ids) {
      const out = {}, r = pb.authStore.record;
      for (const id of ids) if (r && id === r.id) out[id] = { name: r.name || (r.email || "").split("@")[0] || "You" };
      return out;
    },
  };

  window.claude = {
    async use(name) {
      await ready;
      if (name === "db") return db;
      if (name === "assets") return assets;
      if (name === "user") return user;
      throw new Error("Not available: " + name);
    },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startSession);
  else startSession();
})();

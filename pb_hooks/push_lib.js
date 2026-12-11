// Shared helpers for the reminder hooks. (Each PocketBase hook runs in its own scope, so they share code through require.)

const isWin = () => $os.getenv("OS") === "Windows_NT";
const binPath = () => __hooks + "/bin/corkboard-push" + (isWin() ? ".exe" : "");
const vapidFile = () => $app.dataDir() + "/vapid.json";

function run(args) {
  const cmd = $os.cmd(binPath(), ...args);
  return String(toString(cmd.output())).trim();
}

function publicKey() {
  return run(["vapid", vapidFile()]);
}

// Returns "ok", "gone" (the device unsubscribed: delete it) or "error: ...".
function sendTo(sub, payload) {
  try {
    const out = run(["send", "--vapid", vapidFile(), "--subject", "mailto:corkboard@localhost",
      "--endpoint", sub.getString("endpoint"), "--p256dh", sub.getString("p256dh"), "--auth", sub.getString("auth"),
      "--payload", JSON.stringify(payload)]);
    if (out.indexOf("OK") === 0) return "ok";
    if (out.indexOf("GONE") === 0) return "gone";
    return "error: " + out;
  } catch (err) {
    return "error: " + err;
  }
}

function subsOf(ownerId) {
  try { return $app.findRecordsByFilter("push_subs", "owner = {:o}", "", 50, 0, { o: ownerId }); } catch (e) { return []; }
}

function sendToOwner(ownerId, payload) {
  const res = { sent: 0, gone: 0, errors: [] };
  for (const sub of subsOf(ownerId)) {
    const r = sendTo(sub, payload);
    if (r === "ok") res.sent++;
    else if (r === "gone") { res.gone++; try { $app.delete(sub); } catch (e) {} }
    else res.errors.push(r);
  }
  return res;
}

function textOf(d) {
  const strip = (h) => String(h || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const t = d.title || d.name || strip(d.html) || d.caption || "";
  if (t) return String(t).slice(0, 90);
  return { todo: "To-do list", table: "Table", link: "Link", image: "Photo", file: "File", column: "Column", note: "Note", board: "Board", swatch: "Color" }[d.type] || "Reminder";
}

function boardName(boardId) {
  if (!boardId || boardId === "home") return "Home";
  if (boardId === "inbox") return "Inbox";
  try { return JSON.parse($app.findRecordById("boards", boardId).getString("data")).name || "Untitled board"; } catch (e) { return ""; }
}

// Called once a minute: sends each reminder that has come due, once.
function runReminders() {
  const now = Date.now();
  let recs = [];
  try { recs = $app.findRecordsByFilter("items", "data.due > 0", "", 1000, 0); } catch (e) { console.log("reminders: " + e); return; }
  const sent = {};
  for (const rec of recs) {
    let d;
    try { d = JSON.parse(rec.getString("data")); } catch (e) { continue; }
    if (!d || d.deleted || typeof d.due !== "number" || typeof d.remind !== "number") continue;
    const fireAt = d.due - d.remind;
    if (now < fireAt || now > d.due + 12 * 3600 * 1000) continue;
    const key = rec.id + ":" + d.due + ":" + d.remind;
    try { $app.findFirstRecordByFilter("push_sent", "key = {:k}", { k: key }); continue; } catch (e) { /* not sent yet */ }
    try {
      const log = new Record($app.findCollectionByNameOrId("push_sent"));
      log.set("key", key); $app.save(log);
    } catch (e) { continue; }
    const owner = rec.getString("owner");
    const board = boardName(d.board);
    sent[key] = sendToOwner(owner, { title: textOf(d), due: d.due, remind: d.remind, board: board, boardId: d.board || "home", item: rec.id, tag: key });
  }
  // keep the log tidy
  if (new Date().getMinutes() === 0) {
    try {
      const old = $app.findRecordsByFilter("push_sent", "created < {:c}", "", 500, 0, { c: new Date(now - 30 * 86400000).toISOString().replace("T", " ") });
      for (const r of old) $app.delete(r);
    } catch (e) {}
  }
  return sent;
}

module.exports = { publicKey, sendToOwner, runReminders };

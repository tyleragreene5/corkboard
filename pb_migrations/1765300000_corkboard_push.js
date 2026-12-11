/// <reference path="../pb_data/types.d.ts" />
// Reminders. push_subs holds each device that turned notifications on (private to its owner).
// push_sent is a private log, used only by the server hook, so a reminder is never sent twice.

const OWN = "owner = @request.auth.id";
const CREATE = "@request.auth.id != '' && @request.body.owner = @request.auth.id";
const UPDATE = OWN + " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";

migrate((app) => {
  app.save(new Collection({
    type: "base", name: "push_subs",
    listRule: OWN, viewRule: OWN, createRule: CREATE, updateRule: UPDATE, deleteRule: OWN,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: "_pb_users_auth_", maxSelect: 1, cascadeDelete: true },
      { name: "endpoint", type: "text", required: true, max: 2000 },
      { name: "p256dh", type: "text", required: true, max: 200 },
      { name: "auth", type: "text", required: true, max: 100 },
      { name: "ua", type: "text", max: 300 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_push_subs_endpoint ON push_subs (endpoint)", "CREATE INDEX idx_push_subs_owner ON push_subs (owner)"],
  }));
  app.save(new Collection({
    type: "base", name: "push_sent",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { name: "key", type: "text", required: true, max: 300 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_push_sent_key ON push_sent (key)"],
  }));
}, (app) => {
  for (const n of ["push_sent", "push_subs"]) {
    try { app.delete(app.findCollectionByNameOrId(n)); } catch (e) {}
  }
});

/// <reference path="../pb_data/types.d.ts" />
// Corkboard schema. Every record has an owner, and each person only sees and changes their own,
// so a second account later starts with an empty, private workspace. Board sharing (Part 2)
// will widen these rules with a members table instead of changing the data.

const OWN = "owner = @request.auth.id";
const CREATE = "@request.auth.id != '' && @request.body.owner = @request.auth.id";
const UPDATE = OWN + " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";

// Corkboard makes its own ids (letters and digits), so records keep them as-is.
const idField = () => ({
  name: "id", type: "text", system: true, primaryKey: true, required: true,
  min: 3, max: 64, pattern: "^[A-Za-z0-9_-]+$", autogeneratePattern: "[a-z0-9]{15}",
});
const owner = () => ({ name: "owner", type: "relation", required: true, collectionId: "_pb_users_auth_", maxSelect: 1, cascadeDelete: true });
const stamps = () => [
  { name: "created", type: "autodate", onCreate: true, onUpdate: false },
  { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
];
const rules = { listRule: OWN, viewRule: OWN, createRule: CREATE, updateRule: UPDATE, deleteRule: OWN };

function dataCollection(name, maxSize, withBoard) {
  const fields = [idField(), owner()];
  if (withBoard) fields.push({ name: "board", type: "text", max: 64 });
  fields.push({ name: "data", type: "json", maxSize }, ...stamps());
  const indexes = ["CREATE INDEX idx_" + name + "_owner ON " + name + " (owner)"];
  if (withBoard) indexes.push("CREATE INDEX idx_" + name + "_board ON " + name + " (board)");
  return new Collection({ type: "base", name, ...rules, fields, indexes });
}

migrate((app) => {
  app.save(dataCollection("boards", 2 * 1024 * 1024, false));
  app.save(dataCollection("items", 8 * 1024 * 1024, true));
  app.save(dataCollection("templates", 32 * 1024 * 1024, false));
  app.save(dataCollection("comments", 1024 * 1024, true));

  // Which comment threads each person has read, one record per person.
  app.save(new Collection({
    type: "base", name: "reads", ...rules,
    fields: [idField(), owner(), { name: "data", type: "json", maxSize: 1024 * 1024 }, ...stamps()],
  }));

  // Uploaded files of any type. Corkboard links to them by URL.
  app.save(new Collection({
    type: "base", name: "uploads", ...rules,
    fields: [
      owner(),
      { name: "file", type: "file", required: true, maxSelect: 1, maxSize: 4 * 1024 * 1024 * 1024 },
      { name: "name", type: "text", max: 500 },
      ...stamps(),
    ],
    indexes: ["CREATE INDEX idx_uploads_owner ON uploads (owner)"],
  }));

  // Accounts: no public sign-up (accounts are made in the admin dashboard), and sign-ins last 30 days.
  const users = app.findCollectionByNameOrId("users");
  users.createRule = null;
  users.authToken.duration = 30 * 24 * 60 * 60;
  app.save(users);
}, (app) => {
  for (const n of ["uploads", "reads", "comments", "templates", "items", "boards"]) {
    try { app.delete(app.findCollectionByNameOrId(n)); } catch (e) {}
  }
});

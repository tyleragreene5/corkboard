/// <reference path="../pb_data/types.d.ts" />
// Corkboard reminders: a once-a-minute check for cards whose reminder time has come, plus two small routes the app uses.

cronAdd("corkboard-reminders", "* * * * *", () => {
  try { require(`${__hooks}/push_lib.js`).runReminders(); } catch (e) { console.log("corkboard reminders: " + e); }
});

// The public half of the server's push key, which the browser needs to subscribe. Created on first use.
routerAdd("GET", "/api/corkboard/push-key", (e) => {
  try {
    return e.json(200, { key: require(`${__hooks}/push_lib.js`).publicKey() });
  } catch (err) {
    return e.json(500, { error: "Push isn't set up on this server: " + err });
  }
});

// "Send a test notification" button: pushes to the signed-in person's own devices only.
routerAdd("POST", "/api/corkboard/push-test", (e) => {
  const lib = require(`${__hooks}/push_lib.js`);
  const res = lib.sendToOwner(e.auth.id, { title: "Corkboard test", body: "Notifications are working on this device.", test: true, tag: "corkboard-test" });
  return e.json(200, res);
}, $apis.requireAuth());

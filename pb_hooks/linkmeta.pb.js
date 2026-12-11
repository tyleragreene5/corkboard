/// <reference path="../pb_data/types.d.ts" />
// Link cards ask this for a page's title, description and picture, so a pasted link shows what it actually leads to.
routerAdd("GET", "/api/corkboard/link-meta", (e) => {
  const url = String(e.request.url.query().get("url") || "").trim();
  try {
    return e.json(200, require(`${__hooks}/linkmeta_lib.js`).lookup(url));
  } catch (err) {
    return e.json(200, { error: String(err.message || err) });
  }
}, $apis.requireAuth());

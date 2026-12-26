/* EuroMCP: cookie-free, first-party page-view counter. Sends only the path and the referrer. */
(function () {
  try {
    if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") return;
    var url = "/api/v1/analytics/pageview";
    var body = JSON.stringify({ path: location.pathname, referrer: document.referrer || "" });
    if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "application/json" }))) return;
    if (window.fetch) fetch(url, { method: "POST", body: body, headers: { "content-type": "application/json" }, keepalive: true, credentials: "omit" }).catch(function () {});
  } catch (e) { /* never break the page */ }
})();

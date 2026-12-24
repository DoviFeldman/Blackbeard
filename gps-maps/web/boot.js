/* Picks the map engine and loads the scripts in order.
 * Modern browsers get MapLibre GL 5 (needs WebGL2 + ES2020). Old WebViews (e.g. the
 * stock WebView of an Android 9 phone or emulator that never got updates) get
 * MapLibre GL 1.15 (WebGL1, ES5) with a built-in style, so the map still shows. */
(function () {
  "use strict";
  function modernJs() {
    try { new Function("var a = {}; return a?.b ?? 1;"); return true; } catch (e) { return false; }
  }
  function webgl2() {
    try { return !!document.createElement("canvas").getContext("webgl2"); } catch (e) { return false; }
  }
  // Chrome may fire beforeinstallprompt before app.js has loaded: keep it for the
  // "Install app" menu item.
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    window.__gpsmapsInstallPrompt = e;
    console.log("GPSMAPS install prompt available");
    try { window.dispatchEvent(new Event("gpsmaps-installprompt")); } catch (err) { /* very old WebView */ }
  });
  var legacy = /[?&#]legacy=1/.test(location.search + location.hash) || !modernJs() || !webgl2();
  window.GPSMAPS_LEGACY = legacy;
  // the chosen theme, before the first paint (the old engine only has the original look)
  if (!legacy && window.GpsThemes) window.GpsThemes.applyPage(window.GpsThemes.saved());
  (function diag() {
    var gl = null, info = "none";
    try { gl = document.createElement("canvas").getContext("webgl") || document.createElement("canvas").getContext("experimental-webgl"); } catch (e) { /* ignore */ }
    if (gl) {
      var ext = gl.getExtension("WEBGL_debug_renderer_info");
      info = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      try { // can it actually draw? clear to red and read back one pixel
        gl.clearColor(1, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        var px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        info += " readback=" + px[0] + "," + px[1] + "," + px[2];
      } catch (e) { info += " readback-error"; }
    }
    console.log("GPSMAPS engine=" + (legacy ? "maplibre-1.15" : "maplibre-5") + " webgl=" + info + " ua=" + navigator.userAgent);
  })();

  var css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = legacy ? "vendor/legacy/maplibre-gl.css" : "vendor/maplibre-gl.css";
  document.head.insertBefore(css, document.head.querySelector('link[href="style.css"]'));

  var scripts = legacy
    ? ["vendor/legacy/maplibre-gl.js", "route-link.js", "app.js"]
    : ["vendor/maplibre-gl.js", "vendor/pmtiles.js", "vendor/basemaps.js", "route-link.js", "app.js"];
  (function next(i) {
    if (i >= scripts.length) return;
    var s = document.createElement("script");
    s.src = scripts[i];
    s.onload = function () { next(i + 1); };
    s.onerror = function () { console.error("failed to load " + scripts[i]); };
    document.body.appendChild(s);
  })(0);
})();

/*
 * GATEBILL TAP ONLINE — il bottone «Fattura con Gatebill» nel checkout di un negozio web.
 *
 * Come si usa (una riga, prima della chiusura del body della pagina di pagamento):
 *
 *   <script src="https://app.gatebill.it/tap.js"
 *           data-key="gbw_…"            la chiave PUBBLICA del negozio (checkout-key)
 *           data-amount="123.45"        il totale da pagare, in euro
 *           data-order="ORD-2026-1234"  il numero d'ordine (il server lo userà per emettere)
 *           data-return="https://negozio.it/checkout"   (facoltativo) dove torna il cliente dal telefono
 *           data-target="#gatebill"     (facoltativo) dove mettere il bottone; altrimenti dove sta lo script
 *           data-input="gatebill_session_id"            (facoltativo) nome del campo nascosto aggiunto al form
 *           data-lang="it"              it | en
 *           data-color="#0a0c11"        (facoltativo) colore del bottone
 *   ></script>
 *
 * Oppure da JavaScript: Gatebill.tap({ key, amount, order, target, onResolved(session) {…} }).
 *
 * Cosa fa. Al clic apre una sessione (importo + ordine) e mostra un QR: il cliente lo inquadra
 * con l'app Gatebill dal telefono (o, se è già sul telefono, tocca «Apri Gatebill») e dice a
 * quale azienda va la fattura. La pagina lo vede (polling) e scrive l'id della sessione in un
 * campo nascosto del form di pagamento; emette un evento «gatebill:resolved» sul documento.
 * Il server del negozio, incassato il pagamento, chiama issue con la chiave segreta:
 * la fattura nasce al pagamento. Qui non passa nessun dato di carta e nessuna chiave segreta.
 *
 * Il QR è disegnato qui dentro (codificatore QR completo, modalità byte, correzione M,
 * versioni 1–10): nessuna libreria esterna, nessun servizio terzo che veda il link.
 */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ QR
  // Tabelle per il livello di correzione M: [codeword totali, EC per blocco, blocchi gruppo 1, dati per blocco g1, blocchi g2, dati g2]
  var EC_M = [null,
    [26, 10, 1, 16, 0, 0], [44, 16, 1, 28, 0, 0], [70, 26, 1, 44, 0, 0], [100, 18, 2, 32, 0, 0], [134, 24, 2, 43, 0, 0],
    [172, 16, 4, 27, 0, 0], [196, 18, 4, 31, 0, 0], [242, 22, 2, 38, 2, 39], [292, 22, 3, 36, 2, 37], [346, 26, 4, 43, 1, 44]];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  var REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  var EXP = new Array(512), LOG = new Array(256);
  (function () { var x = 1; for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255]; })();
  function gmul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
  function rsGenerator(n) { var g = [1]; for (var i = 0; i < n; i++) { var ng = new Array(g.length + 1).fill(0); for (var j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], EXP[i]); } g = ng; } return g; }
  function rsEncode(data, n) {
    var g = rsGenerator(n), r = new Array(n).fill(0);
    for (var i = 0; i < data.length; i++) { var f = data[i] ^ r[0]; r.shift(); r.push(0); if (f) for (var j = 0; j < n; j++) r[j] ^= gmul(g[j + 1], f); }
    return r;
  }
  // BCH: resto della divisione di value·x^k per il polinomio (format: k=10, poly 0x537; version: k=12, poly 0x1F25)
  function bchRemainder(value, k, poly) { var v = value << k, deg = poly.toString(2).length - 1; for (var i = 31; i >= deg; i--) if (v & (1 << i)) v ^= poly << (i - deg); return v; }

  function encodeQR(text) {
    var bytes = [], i, j;
    for (i = 0; i < text.length; i++) { var c = text.charCodeAt(i); if (c < 128) bytes.push(c); else if (c < 2048) bytes.push(192 | (c >> 6), 128 | (c & 63)); else bytes.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
    var ver = 0, cap;
    for (i = 1; i <= 10; i++) { cap = EC_M[i][2] * EC_M[i][3] + EC_M[i][4] * EC_M[i][5] - (i < 10 ? 2 : 3); if (bytes.length <= cap) { ver = i; break; } }
    if (!ver) throw new Error("QR: testo troppo lungo");
    var t = EC_M[ver], dataLen = t[2] * t[3] + t[4] * t[5];
    var bits = [];
    function put(v, n) { for (var b = n - 1; b >= 0; b--) bits.push((v >> b) & 1); }
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
    for (i = 0; i < bytes.length; i++) put(bytes[i], 8);
    put(0, Math.min(4, dataLen * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) { var v = 0; for (j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; data.push(v); }
    for (i = 0; data.length < dataLen; i++) data.push(i % 2 ? 0x11 : 0xec);
    // blocchi + interleaving
    var blocks = [], ecs = [], p = 0;
    for (i = 0; i < t[2]; i++) { blocks.push(data.slice(p, p + t[3])); p += t[3]; }
    for (i = 0; i < t[4]; i++) { blocks.push(data.slice(p, p + t[5])); p += t[5]; }
    for (i = 0; i < blocks.length; i++) ecs.push(rsEncode(blocks[i], t[1]));
    var seq = [], maxLen = Math.max(t[3], t[5]);
    for (i = 0; i < maxLen; i++) for (j = 0; j < blocks.length; j++) if (i < blocks[j].length) seq.push(blocks[j][i]);
    for (i = 0; i < t[1]; i++) for (j = 0; j < ecs.length; j++) seq.push(ecs[j][i]);
    var stream = [];
    for (i = 0; i < seq.length; i++) for (j = 7; j >= 0; j--) stream.push((seq[i] >> j) & 1);
    for (i = 0; i < REMAINDER[ver]; i++) stream.push(0);

    // matrice
    var N = ver * 4 + 17, m = [], fn = [];
    for (i = 0; i < N; i++) { m.push(new Array(N).fill(0)); fn.push(new Array(N).fill(false)); }
    function set(r, c, v) { m[r][c] = v ? 1 : 0; fn[r][c] = true; }
    function finder(r, c) { for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) { var rr = r + dr, cc = c + dc; if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue; var on = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)); set(rr, cc, on); } }
    finder(0, 0); finder(0, N - 7); finder(N - 7, 0);
    for (i = 8; i < N - 8; i++) { if (!fn[6][i]) set(6, i, i % 2 === 0); if (!fn[i][6]) set(i, 6, i % 2 === 0); }
    var al = ALIGN[ver];
    for (i = 0; i < al.length; i++) for (j = 0; j < al.length; j++) {
      var ar = al[i], ac = al[j], last = al.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;   // sui tre finder non si disegna
      for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++) set(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
    set(N - 8, 8, 1); // modulo scuro
    // aree riservate (formato, versione)
    for (i = 0; i < 9; i++) { if (!fn[8][i]) set(8, i, 0); if (!fn[i][8]) set(i, 8, 0); }
    for (i = 0; i < 8; i++) { if (!fn[8][N - 1 - i]) set(8, N - 1 - i, 0); if (!fn[N - 1 - i][8]) set(N - 1 - i, 8, 0); }
    if (ver >= 7) for (i = 0; i < 6; i++) for (j = 0; j < 3; j++) { set(i, N - 11 + j, 0); set(N - 11 + j, i, 0); }

    // posizionamento dei dati (zig-zag dal basso a destra, colonna 6 saltata)
    var k = 0, up = true;
    for (var col = N - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var row0 = 0; row0 < N; row0++) {
        var row = up ? N - 1 - row0 : row0;
        for (var d = 0; d < 2; d++) { var cc = col - d; if (fn[row][cc]) continue; m[row][cc] = k < stream.length ? stream[k] : 0; k++; }
      }
      up = !up;
    }

    // maschera migliore (penalità standard)
    var MASK = [function (r, c) { return (r + c) % 2 === 0; }, function (r) { return r % 2 === 0; }, function (r, c) { return c % 3 === 0; }, function (r, c) { return (r + c) % 3 === 0; },
      function (r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; }, function (r, c) { return (r * c) % 2 + (r * c) % 3 === 0; },
      function (r, c) { return ((r * c) % 2 + (r * c) % 3) % 2 === 0; }, function (r, c) { return ((r + c) % 2 + (r * c) % 3) % 2 === 0; }];
    function applyMask(mi) { var out = m.map(function (row) { return row.slice(); }); for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (!fn[r][c] && MASK[mi](r, c)) out[r][c] ^= 1; writeFormat(out, mi); return out; }
    function writeFormat(mat, mi) {
      var f = (0 << 3) | mi; // livello M = 00
      var bitsF = ((f << 10) | bchRemainder(f, 10, 0x537)) ^ 0x5412;
      for (var b = 0; b < 15; b++) {
        var v = (bitsF >> b) & 1;   // le due copie, nelle posizioni standard (ISO 18004 §7.9)
        if (b < 6) { mat[b][8] = v; mat[8][N - 1 - b] = v; }
        else if (b < 8) { mat[b + 1][8] = v; mat[8][N - 1 - b] = v; }
        else if (b === 8) { mat[8][7] = v; mat[N - 7][8] = v; }
        else { mat[8][14 - b] = v; mat[N - 15 + b][8] = v; }
      }
      if (ver >= 7) {
        var vi = (ver << 12) | bchRemainder(ver, 12, 0x1f25);
        for (var q = 0; q < 18; q++) { var bit = (vi >> q) & 1, rr = Math.floor(q / 3), cc = N - 11 + (q % 3); mat[rr][cc] = bit; mat[cc][rr] = bit; }
      }
    }
    function penalty(mat) {
      var s = 0, r, c, run, prev, cnt;
      for (r = 0; r < N; r++) { run = 0; prev = -1; for (c = 0; c < N; c++) { if (mat[r][c] === prev) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else { prev = mat[r][c]; run = 1; } } }
      for (c = 0; c < N; c++) { run = 0; prev = -1; for (r = 0; r < N; r++) { if (mat[r][c] === prev) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else { prev = mat[r][c]; run = 1; } } }
      for (r = 0; r < N - 1; r++) for (c = 0; c < N - 1; c++) { var v = mat[r][c]; if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) s += 3; }
      var P1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], P2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
      function matchAt(getter) { for (var x = 0; x <= N - 11; x++) { var a = true, b = true; for (var y = 0; y < 11; y++) { var g = getter(x + y); if (g !== P1[y]) a = false; if (g !== P2[y]) b = false; if (!a && !b) break; } if (a || b) s += 40; } }
      for (r = 0; r < N; r++) (function (rr) { matchAt(function (x) { return mat[rr][x]; }); })(r);
      for (c = 0; c < N; c++) (function (cc) { matchAt(function (x) { return mat[x][cc]; }); })(c);
      cnt = 0; for (r = 0; r < N; r++) for (c = 0; c < N; c++) cnt += mat[r][c];
      var pct = (cnt * 100) / (N * N), prev5 = Math.floor(pct / 5) * 5; s += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(prev5 + 5 - 50) / 5) * 10;
      return s;
    }
    var best = null, bestScore = Infinity;
    for (i = 0; i < 8; i++) { var cand = applyMask(i), sc = penalty(cand); if (sc < bestScore) { bestScore = sc; best = cand; } }
    return best;
  }
  function qrSvg(text, size) {
    var m = encodeQR(text), N = m.length, q = 4, S = N + q * 2, d = "";
    for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (m[r][c]) d += "M" + (c + q) + " " + (r + q) + "h1v1h-1z";
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + S + " " + S + '" width="' + size + '" height="' + size + '" shape-rendering="crispEdges" role="img" aria-label="QR Gatebill"><rect width="' + S + '" height="' + S + '" fill="#fff"/><path d="' + d + '" fill="#0a0c11"/></svg>';
  }

  // ------------------------------------------------------------------ testi
  var T = {
    it: { button: "Fattura con Gatebill", title: "Fattura elettronica, senza compilare niente", scan: "Inquadra il QR con l'app Gatebill: dici a quale azienda va la fattura e il negozio la emette quando paghi.",
      open: "Apri Gatebill", opening: "Un attimo…", waiting: "Aspetto la conferma dal telefono…", resolved: "Fattura intestata a", born: "nasce al pagamento. Niente da compilare.", change: "cambia",
      declined: "Operazione annullata.", expired: "Codice scaduto: riprova.", error: "Gatebill non risponde: riprova tra poco.", close: "Chiudi", noapp: "Non hai Gatebill?", get: "Scarica l'app", amount: "Importo" },
    en: { button: "Invoice with Gatebill", title: "E-invoice, nothing to fill in", scan: "Scan the QR with the Gatebill app: pick the company the invoice goes to and the shop issues it when you pay.",
      open: "Open Gatebill", opening: "One moment…", waiting: "Waiting for the confirmation from your phone…", resolved: "Invoice to", born: "is born at payment. Nothing to fill in.", change: "change",
      declined: "Cancelled.", expired: "Code expired: try again.", error: "Gatebill is not answering: try again shortly.", close: "Close", noapp: "No Gatebill yet?", get: "Get the app", amount: "Amount" }
  };
  var CSS = ".gbtap-btn{display:inline-flex;align-items:center;gap:10px;padding:12px 18px;border-radius:12px;border:1px solid transparent;background:var(--gbtap,#0a0c11);color:#fff;font:600 15px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;cursor:pointer;text-decoration:none;box-sizing:border-box;max-width:100%}" +
    ".gbtap-btn:hover{filter:brightness(1.12)}.gbtap-btn:focus-visible{outline:3px solid #5b8cff;outline-offset:2px}.gbtap-btn svg{flex:none}" +
    ".gbtap-done{display:inline-flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;border:1px solid #34d399;background:#ecfdf5;color:#065f46;font:14px/1.35 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:100%;box-sizing:border-box}.gbtap-done b{color:#064e3b}.gbtap-done a{color:#065f46;margin-left:6px;font-size:13px}" +
    ".gbtap-veil{position:fixed;inset:0;background:rgba(10,12,17,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147483000;font:15px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#17202a}" +
    ".gbtap-card{background:#fff;border-radius:18px;padding:22px 22px 18px;width:min(420px,100%);box-shadow:0 24px 60px rgba(0,0,0,.35);text-align:center;box-sizing:border-box;position:relative}" +
    ".gbtap-card h2{margin:0 0 6px;font-size:19px;line-height:1.25;font-weight:650}.gbtap-card p{margin:6px 0;color:#5f6b7a;font-size:14px}.gbtap-qr{margin:14px auto 8px;width:220px;max-width:70vw;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb}.gbtap-qr svg{display:block;width:100%;height:auto}" +
    ".gbtap-amt{font-size:26px;font-weight:700;letter-spacing:-.01em;margin:2px 0 4px;color:#0a0c11}.gbtap-state{min-height:20px;font-size:13px;color:#5f6b7a}.gbtap-state.err{color:#b4232c}" +
    ".gbtap-open{display:inline-block;margin:8px 0 4px;padding:12px 18px;border-radius:12px;background:var(--gbtap,#0a0c11);color:#fff;font-weight:600;text-decoration:none}" +
    ".gbtap-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:22px;line-height:1;color:#7d8795;cursor:pointer;padding:4px 8px}.gbtap-x:hover{color:#0a0c11}.gbtap-foot{margin-top:12px;font-size:12px;color:#7d8795}.gbtap-foot a{color:#1f5f8b}" +
    "@media (prefers-reduced-motion:no-preference){.gbtap-card{animation:gbtap-in .18s ease-out}@keyframes gbtap-in{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}}";
  var MARK = '<svg width="20" height="20" viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#5b8cff"/><g fill="none" stroke="#0a0c11" stroke-width="34" stroke-linecap="round"><path d="M206 206a70 70 0 0 1 0 100"/><path d="M258 170a122 122 0 0 1 0 172"/><path d="M310 134a174 174 0 0 1 0 244"/></g><circle cx="166" cy="256" r="22" fill="#0a0c11"/></svg>';

  var API_DEFAULT = "https://makvfibtygcgaboldnur.supabase.co/functions/v1/gatebill-pos";
  var APP_DEFAULT = "https://app.gatebill.it";

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function eur(n, cur) { try { return new Intl.NumberFormat(document.documentElement.lang || "it-IT", { style: "currency", currency: cur || "EUR" }).format(n); } catch (e) { return n.toFixed(2) + " " + (cur || "EUR"); } }
  function isPhone() { return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (window.matchMedia && window.matchMedia("(pointer:coarse) and (max-width: 900px)").matches); }

  function tap(opts) {
    opts = opts || {};
    var key = opts.key, lang = T[opts.lang] ? opts.lang : (String(document.documentElement.lang || navigator.language || "it").slice(0, 2) === "en" ? "en" : "it"), t = T[lang];
    if (!key || !/^gbw_[0-9a-f]{48}$/.test(key)) { console.error("Gatebill tap: manca data-key (chiave pubblica gbw_…)"); return null; }
    var api = (opts.api || API_DEFAULT).replace(/\/$/, ""), app = (opts.app || APP_DEFAULT).replace(/\/$/, "");
    var target = typeof opts.target === "string" ? document.querySelector(opts.target) : opts.target;
    if (!target) { target = document.createElement("span"); (opts.anchor || document.body).parentNode.insertBefore(target, opts.anchor || null); }
    if (!document.getElementById("gbtap-css")) { var st = document.createElement("style"); st.id = "gbtap-css"; st.textContent = CSS; document.head.appendChild(st); }
    if (opts.color && /^#[0-9a-f]{6}$/i.test(opts.color)) target.style.setProperty("--gbtap", opts.color);

    var state = { session: null, timer: null, veil: null };
    var btn = document.createElement("button");
    btn.type = "button"; btn.className = "gbtap-btn"; btn.innerHTML = MARK + "<span>" + esc(t.button) + "</span>";
    target.appendChild(btn);

    function amountNow() { var a = typeof opts.amount === "function" ? opts.amount() : opts.amount; a = Number(String(a).replace(",", ".")); return Number.isFinite(a) && a > 0 ? Math.round(a * 100) / 100 : null; }
    function call(path, body, method) {
      return fetch(api + "/" + path, { method: method || "POST", headers: { "content-type": "application/json", "x-gatebill-pos": key }, body: body ? JSON.stringify(body) : undefined })
        .then(function (r) { return r.json().catch(function () { return { error: "risposta non valida" }; }); });
    }
    function hiddenInput(sessionId) {
      var name = opts.input || "gatebill_session_id", form = opts.form ? document.querySelector(opts.form) : (target.closest ? target.closest("form") : null);
      if (!form) return;
      var inp = form.querySelector('input[name="' + name + '"]');
      if (!inp) { inp = document.createElement("input"); inp.type = "hidden"; inp.name = name; form.appendChild(inp); }
      inp.value = sessionId || "";
    }
    function close() { if (state.timer) { clearTimeout(state.timer); state.timer = null; } if (state.veil) { state.veil.remove(); state.veil = null; } document.removeEventListener("keydown", onKey); }
    function onKey(e) { if (e.key === "Escape") close(); }
    function showDone(s) {
      var done = document.createElement("span"); done.className = "gbtap-done";
      done.innerHTML = MARK.replace('width="20" height="20"', 'width="18" height="18"') + "<span>" + esc(t.resolved) + " <b>" + esc(s.company && s.company.name) + "</b>: " + esc(t.born) + '</span><a href="#" class="gbtap-change">' + esc(t.change) + "</a>";
      btn.replaceWith(done);
      done.querySelector(".gbtap-change").onclick = function (e) { e.preventDefault(); call("decline", { session_id: s.session_id }); state.session = null; hiddenInput(""); done.replaceWith(btn); };
      hiddenInput(s.session_id);
      try { document.dispatchEvent(new CustomEvent("gatebill:resolved", { detail: s })); } catch (e) { /* vecchi browser */ }
      if (typeof opts.onResolved === "function") opts.onResolved(s);
    }
    function open() {
      var amount = amountNow();
      if (!amount) { console.error("Gatebill tap: importo mancante o non valido"); return; }
      close();
      var veil = document.createElement("div"); veil.className = "gbtap-veil"; veil.setAttribute("role", "dialog"); veil.setAttribute("aria-modal", "true"); veil.setAttribute("aria-label", t.title);
      veil.innerHTML = '<div class="gbtap-card"><button class="gbtap-x" type="button" aria-label="' + esc(t.close) + '">×</button><h2>' + esc(t.title) + '</h2><div class="gbtap-amt">' + esc(eur(amount, opts.currency)) + '</div><div class="gbtap-body"><p>' + esc(t.opening) + "</p></div></div>";
      document.body.appendChild(veil); state.veil = veil;
      veil.querySelector(".gbtap-x").onclick = close;
      veil.addEventListener("click", function (e) { if (e.target === veil) close(); });
      document.addEventListener("keydown", onKey);
      var body = veil.querySelector(".gbtap-body");
      call("resolve", { amount: amount, currency: opts.currency || "EUR", order_ref: opts.order || null, return_url: opts.returnUrl || (location.protocol === "https:" ? location.href.split("#")[0] : null), platform: "checkout" })
        .then(function (r) {
          if (!r || r.error || !r.claim_url) { body.innerHTML = '<p class="gbtap-state err">' + esc((r && r.error) || t.error) + "</p>"; return; }
          state.session = r;
          var phone = isPhone();
          body.innerHTML = (phone ? '<a class="gbtap-open" href="' + esc(r.claim_url) + '" target="_blank" rel="noopener">' + esc(t.open) + "</a><p>" + esc(t.scan) + "</p>" : "<p>" + esc(t.scan) + '</p><div class="gbtap-qr">' + qrSvg(r.claim_url, 220) + "</div>") +
            '<div class="gbtap-state">' + esc(t.waiting) + '</div><div class="gbtap-foot">' + esc(t.noapp) + ' <a href="' + esc(app) + '/" target="_blank" rel="noopener">' + esc(t.get) + "</a></div>";
          var started = Date.now();
          var poll = function () {
            if (!state.veil) return;
            call("session?id=" + encodeURIComponent(r.session_id), null, "GET").then(function (s) {
              var st = veil.querySelector(".gbtap-state");
              if (s && s.status === "resolved") { close(); showDone(s); return; }
              if (s && (s.status === "declined" || s.status === "expired")) { if (st) { st.textContent = s.status === "expired" ? t.expired : t.declined; st.className = "gbtap-state err"; } return; }
              state.timer = setTimeout(poll, Date.now() - started < 120000 ? 2000 : 5000);
            }).catch(function () { state.timer = setTimeout(poll, 4000); });
          };
          state.timer = setTimeout(poll, 2000);
        })
        .catch(function () { body.innerHTML = '<p class="gbtap-state err">' + esc(t.error) + "</p>"; });
    }
    btn.onclick = open;
    return { open: open, close: close, session: function () { return state.session; } };
  }

  // ------------------------------------------------------------------ avvio da <script data-…>
  var Gatebill = root.Gatebill || {};
  Gatebill.tap = tap; Gatebill.qrSvg = qrSvg; Gatebill.encodeQR = encodeQR;
  root.Gatebill = Gatebill;
  var me = typeof document !== "undefined" ? document.currentScript : null;
  if (me && me.dataset && me.dataset.key) {
    var d = me.dataset;
    var run = function () {
      tap({ key: d.key, amount: d.amount, currency: d.currency, order: d.order, returnUrl: d["return"], target: d.target || null, anchor: d.target ? null : me,
        input: d.input, form: d.form, lang: d.lang, color: d.color, api: d.api, app: d.app });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { encodeQR: encodeQR, qrSvg: qrSvg };
})(typeof window !== "undefined" ? window : globalThis);

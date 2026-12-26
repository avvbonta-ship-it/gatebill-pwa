/*
 * LINGUE. La pagina è scritta in una lingua (data-da) e questo motore la mostra in quella del telefono: guarda ciò che
 * compare e lo cambia con le traduzioni di gatebill-lingue. Le traduzioni nascono dal codice della pagina, mai dallo
 * schermo: nessun dato dei clienti esce da qui. Lettere, contratti e testi da mandare (textarea) non si toccano.
 */
(() => {
  const io = document.currentScript, DA = io.dataset.da || "it", APP = io.dataset.app || "app", V = new URL(io.src).searchParams.get("v") || "";
  const NOMI = { bg: "Български", cs: "Čeština", da: "Dansk", de: "Deutsch", el: "Ελληνικά", en: "English", es: "Español", et: "Eesti", fi: "Suomi", fr: "Français", ga: "Gaeilge", hr: "Hrvatski", hu: "Magyar", is: "Íslenska", it: "Italiano", lt: "Lietuvių", lv: "Latviešu", mt: "Malti", nb: "Norsk", nl: "Nederlands", pl: "Polski", pt: "Português", ro: "Română", sk: "Slovenčina", sl: "Slovenščina", sv: "Svenska" };
  const LOCALI = { en: "en-GB", it: "it-IT", de: "de-DE", fr: "fr-FR", es: "es-ES", pt: "pt-PT", sv: "sv-SE" }, U = "https://makvfibtygcgaboldnur.supabase.co/functions/v1/gatebill-lingue/";
  const mem = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* memoria piena o spenta */ } }, via: (k) => { try { localStorage.removeItem(k); } catch { /* idem */ } } };
  const base = (l) => { const b = String(l).toLowerCase().split("-")[0]; return b === "no" || b === "nn" ? "nb" : b; };
  const scelta = mem.get("gb.lingua"), L = NOMI[scelta] ? scelta : (navigator.languages?.length ? navigator.languages : [navigator.language || DA]).map(base).find((x) => NOMI[x]) || "en";
  const LOC = LOCALI[L] || L, K = `gb.testi.${APP}.${L}`;
  let testi = null, modelli = [], memo = new Map(); const ultimo = new WeakMap();
  const liscio = (s) => s.replace(/\s+/g, " ").trim(), LETT = /\p{L}/u, e = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function carica(t) {
    testi = t; memo = new Map(); modelli = [];
    for (const [k, v] of Object.entries(t)) if (/\{\d+\}/.test(k)) {
      const pezzi = k.split(/\{\d+\}/), fisso = pezzi.join("").replace(/[^\p{L}]/gu, "").length;
      modelli.push({ re: new RegExp("^" + pezzi.map((p) => e(p).replace(/ /g, "\\s*")).join("([\\s\\S]*?)") + "$"), v, chiave: pezzi.reduce((a, b) => b.trim().length > a.length ? b.trim() : a, ""), fisso, debole: fisso < 9 && !/^\p{L}{5,}/u.test(k) });
    }
    modelli.sort((a, b) => b.fisso - a.fisso);
  }
  /** La traduzione di un testo, o null se non lo conosciamo. Un modello con poche parole vale solo se nei buchi ci sono numeri o testi noti. */
  function tr(s, prof = 0) {
    if (!testi || prof > 3) return null; const k = liscio(s); if (!k || k.length > 3000 || !LETT.test(k)) return null;
    if (Object.hasOwn(testi, k)) return testi[k]; if (memo.has(k)) return memo.get(k); let out = null;
    for (const m of modelli) {
      if (!k.includes(m.chiave)) continue; const x = m.re.exec(k); if (!x) continue;
      const b = x.slice(1).map((y) => ({ y, t: y && LETT.test(y) ? tr(y, prof + 1) : y })); if (m.debole && b.some((z) => z.t == null)) continue;
      out = m.v.replace(/\{(\d+)\}/g, (_, i) => { const z = b[i]; return !z ? "" : z.t == null || z.t === z.y ? z.y : (/^\s/.test(z.y) ? " " : "") + z.t + (/\s$/.test(z.y) ? " " : ""); }).replace(/ {2,}/g, " "); break;
    }
    if (out == null && k.includes(" · ")) { const p = k.split(" · "), q = p.map((y) => tr(y, prof + 1)); if (q.some((y) => y != null)) out = q.map((y, i) => y ?? p[i]).join(" · "); }
    if (out == null) { const m = /^([.,;:)·→←+-]+\s*)(\p{L}[\s\S]*)$/u.exec(k), r = m && tr(m[2], prof + 1); if (r != null) out = m[1] + r; }
    if (out == null) { const i = k.indexOf(": "), a = i > 0 ? tr(k.slice(0, i + 1), prof + 1) ?? tr(k.slice(0, i), prof + 1) : null, b = a != null ? tr(k.slice(i + 2), prof + 1) : null; if (b != null) out = `${a.replace(/\s*:$/, "")}: ${b}`; }
    if (memo.size > 5000) memo.clear(); memo.set(k, out); return out;
  }
  const giro = (s) => { const r = tr(s); if (r == null) return null; const m = /^(\s*)[\s\S]*?(\s*)$/.exec(s); return m[1] + r + m[2]; };
  const FERMI = /^(TEXTAREA|SCRIPT|STYLE|CODE|PRE)$/, ATTR = ["placeholder", "title", "aria-label", "alt"];
  function nodo(n) {
    if (n.nodeType === 3) {
      const p = n.parentElement; if (!p || FERMI.test(p.tagName) || p.closest("[data-noen]") || ultimo.get(n) === n.data) return; const r = giro(n.data);
      if (r != null && r !== n.data) { if (p.tagName === "OPTION" && !p.hasAttribute("value")) p.setAttribute("value", p.text); ultimo.set(n, r); n.data = r; } return;
    }
    if (n.nodeType !== 1 || FERMI.test(n.tagName) && n.tagName !== "TEXTAREA" || n.hasAttribute("data-noen")) return;
    for (const a of ATTR) attributo(n, a); if (n.tagName !== "TEXTAREA") n.childNodes.forEach(nodo);
  }
  function attributo(n, a) { const v = n.getAttribute(a); if (!v || n.closest("[data-noen]")) return; const s = ultimo.get(n) ?? {}; if (s[a] === v) return; const r = giro(v); if (r != null && r !== v) { ultimo.set(n, { ...s, [a]: r }); n.setAttribute(a, r); } }
  function accendi() {
    document.documentElement.lang = L; nodo(document.body); const t = giro(document.title); if (t) document.title = t;
    new MutationObserver((l) => { for (const m of l) { if (m.type === "characterData") nodo(m.target); else if (m.type === "attributes") attributo(m.target, m.attributeName); else m.addedNodes.forEach(nodo); } }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR });
    for (const f of ["confirm", "prompt", "alert"]) { const vero = window[f].bind(window); window[f] = (m, ...r) => vero(typeof m === "string" ? tr(m) ?? m : m, ...r); }
  }
  const corpo = () => document.body && document.readyState !== "loading" ? Promise.resolve() : new Promise((ok) => document.addEventListener("DOMContentLoaded", ok, { once: true }));
  async function prendi() { const r = await fetch(`${U}${L}?app=${APP}&v=${encodeURIComponent(V)}`); if (!r.ok) throw new Error("lingue " + r.status); const d = await r.json(); if (!d.testi || !Object.keys(d.testi).length) throw new Error("lingue vuote"); mem.set(K, JSON.stringify({ v: V, fino: d.completo ? 0 : Date.now() + 36e5, testi: d.testi })); return d.testi; }
  const pronta = L === DA ? Promise.resolve() : (async () => {
    let c = null; try { c = JSON.parse(mem.get(K)); } catch { mem.via(K); }
    // Con una copia in memoria si parte subito; se è di un'altra versione si aggiorna per la prossima volta.
    if (c?.testi) { carica(c.testi); if (c.v !== V || c.fino && c.fino < Date.now()) prendi().catch(() => {}); }
    else { const p = prendi().then(carica); await Promise.race([p.catch(() => {}), new Promise((ok) => setTimeout(ok, 6000))]); if (!testi) return void p.then(corpo).then(accendi).catch(() => {}); }
    await corpo(); accendi();
  })().catch((x) => console.warn("lingue", x));
  /** Il menu delle lingue, uguale in tutte le pagine. */
  function menu(s) { s.dataset.noen = "1"; s.setAttribute("aria-label", "Language"); s.innerHTML = Object.entries(NOMI).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => `<option value="${k}"${k === L ? " selected" : ""}>${v}</option>`).join(""); s.onchange = () => { mem.set("gb.lingua", s.value); location.reload(); }; }
  corpo().then(() => document.querySelectorAll("select[data-lingue]").forEach(menu));
  window.Lingue = { codice: L, da: DA, loc: LOC, pronta, tr: (s) => tr(s) ?? s };
})();

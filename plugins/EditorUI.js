// EditorUI.js (v1.0) — API cliente v4
// Editor visual de la interfaz de Haxball: elegí cualquier parte (chat, marcador, lista de jugadores,
// botones, cancha, lista de salas, menús...) y movela, cambiale el tamaño, la escala, los colores,
// el borde, la letra o la transparencia, u ocultala. Los cambios se guardan y quedan aplicados siempre.
//
// Cómo se usa:
//   F7 (o el botón "🎨 UI", o /ui en el chat)  abre / cierra el editor
//   Mouse encima                                resalta la parte que hay debajo
//   Rueda del mouse                             elige el contenedor (padre) o vuelve al hijo
//   Click                                       la selecciona
//   Arrastrar la parte seleccionada             la mueve
//   Arrastrar los cuadraditos del borde         le cambia el tamaño
//   Flechas (Shift = de a 10 px)                mueven de a 1 px
//   Ctrl+Z                                      deshace     ·   Supr  restablece la parte   ·   Esc  sale
//   /ui reset                                   vuelve todo a como era
//
// Los cambios son CSS por encima del original (no se toca el código del cliente): se aplican con
// selectores estables (clases y data-hook de la interfaz), así siguen ahí aunque la interfaz se redibuje,
// y "Desactivar todo" en Ajustes vuelve a la interfaz original sin perder nada.
module.exports = function (API) {
  const { Plugin, AllowFlags, VariableType } = API;
  Object.setPrototypeOf(this, Plugin.prototype);
  Plugin.call(this, "EditorUI", true, {
    version: "1.0",
    author: "@prodsvnto",
    description: "Mové, agrandá, achicá, recoloreá u ocultá cualquier parte de la interfaz de Haxball (chat, marcador, lista de jugadores, botones, menús...). F7 o /ui abre el editor.",
    allowFlags: AllowFlags.CreateRoom | AllowFlags.JoinRoom,
  });
  this.defineVariable({ name: "teclas", description: "Teclas que abren o cierran el editor.", type: VariableType.Keys, value: ["F7"] });
  this.defineVariable({
    name: "abrirEditor",
    description: "Abre o cierra el editor de la interfaz.",
    type: VariableType.Void,
    value: function () { try { window.dispatchEvent(new CustomEvent("editorui:toggle")); } catch (e) {} },
  });
  this.defineVariable({ name: "aplicarCambios", description: "Aplicar los cambios guardados. Apagado = interfaz original (no se borra nada).", type: VariableType.Boolean, value: true });
  this.defineVariable({ name: "botonUI", description: "Mostrar el botón 🎨 UI en la lista de salas y dentro de la sala.", type: VariableType.Boolean, value: true });
  this.defineVariable({ name: "colorResaltado", description: "Color del recuadro que marca la parte elegida.", type: VariableType.Color, value: 0x4fc3f7 });
};

module.exports.client = function (app) {
  const STORE_KEY = "editorUI.v1";
  const STYLE_ID = "editorUI-style";
  const HOST_TAG = "editorui-root";       // etiqueta propia: ningún selector de la interfaz la alcanza
  const I = " !important";

  // ───────────────────────── guardado
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && typeof s === "object" && s.rules && typeof s.rules === "object") return s;
    } catch (e) {}
    return { rules: {}, panel: null };
  }
  let store = load();
  if (!store.panel) store.panel = { x: Math.max(0, innerWidth - 300), y: 48 };   // a la derecha, abajo de los botones
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {} }, 200);
  };

  // historial para Ctrl+Z
  const history = [];
  const pushHistory = () => {
    history.push(JSON.stringify(store.rules));
    if (history.length > 60) history.shift();
  };
  function undo() {
    if (!history.length) return app.toast("No hay nada para deshacer", { duration: 1200 });
    store.rules = JSON.parse(history.pop());
    commit();
    renderPanel();
  }

  // ───────────────────────── colores
  const hex6 = (c, d) => (typeof c === "number" && c >= 0 ? "#" + (c & 0xffffff).toString(16).padStart(6, "0") : d);
  function rgba(hex, a) {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return hex;
    if (a == null || a >= 1) return hex;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${+a})`;
  }
  function toHex(css) {           // "rgb(1, 2, 3)" → "#010203" (para empezar el selector de color con el color actual)
    const m = String(css).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/);
    if (!m) return null;
    if (m[4] !== undefined && +m[4] === 0) return null;   // transparente
    return "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("");
  }

  // ───────────────────────── reglas → CSS
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  function ruleCss(key, r) {
    const d = [];
    const x = num(r.x) || 0, y = num(r.y) || 0, s = num(r.s);
    if (x || y) d.push(`translate:${x}px ${y}px`);
    if (s != null && s !== 1) d.push(`scale:${s}`, "transform-origin:0 0");
    const w = num(r.w), h = num(r.h);
    if (w != null) d.push(`width:${w}px`, "min-width:0", "max-width:none");
    if (h != null) d.push(`height:${h}px`, "min-height:0", "max-height:none");
    if (w != null || h != null) { d.push("box-sizing:border-box"); if (r.flex) d.push("flex:none"); }
    if (r.ib) d.push("display:inline-block");
    const f = [];
    if (num(r.op) != null && r.op !== 1) f.push(`opacity(${r.op})`);   // filtro: se suma a la opacidad propia (auto-ocultar del chat)
    if (num(r.hue)) f.push(`hue-rotate(${r.hue}deg)`);
    if (num(r.br) != null && r.br !== 1) f.push(`brightness(${r.br})`);
    if (num(r.sat) != null && r.sat !== 1) f.push(`saturate(${r.sat})`);
    if (f.length) d.push("filter:" + f.join(" "));
    if (r.bg) d.push(`background-color:${rgba(r.bg, r.bgA)}`, "background-image:none");
    if (r.fg) d.push(`color:${r.fg}`);
    if (num(r.bw)) d.push(`border:${r.bw}px solid ${r.bc || "#ffffff"}`);
    else if (r.bc) d.push(`border-color:${r.bc}`);
    if (num(r.rad) != null) d.push(`border-radius:${r.rad}px`);
    if (num(r.fs)) d.push(`font-size:${r.fs}px`);
    if (r.top) { d.push("z-index:2147480000"); if (r.pos) d.push("position:relative"); }
    if (r.hide) d.push("visibility:hidden");
    let out = d.length ? `${key}{${d.map((p) => p + I).join(";")}}` : "";
    if (r.fg && r.fgAll) out += `${key} *{color:${r.fg}${I}}`;
    if (r.ff) out += `${key},${key} *{font-family:${r.ff}${I}}`;
    return out;
  }
  let styleEl = null;
  function commit() {
    if (!styleEl || !styleEl.isConnected) {
      document.querySelectorAll("#" + STYLE_ID).forEach((n) => n.remove());
      styleEl = document.createElement("style");
      styleEl.id = STYLE_ID;
      document.head.appendChild(styleEl);
    }
    let text = "";
    if (app.variables.aplicarCambios !== false) {
      for (const key in store.rules) {
        try { if (document.querySelector(key) !== undefined) text += ruleCss(key, store.rules[key]) + "\n"; }
        catch (e) { /* selector inválido (config pegada a mano): se ignora */ }
      }
    }
    if (styleEl.textContent !== text) styleEl.textContent = text;
    save();
  }

  // ───────────────────────── selectores estables
  const TRANSIENT = /^(dragging|selected|picked|editing|hover|hovered|active|focus|focused|on|off|admin|movable|disabled|hidden|show|shown|open|opened|closed|visible|hide-cursor|auto-hide-ui|time-warn|dropdown|touch-layout-editing|resizing|loading|playing|paused|current|highlight)$/i;
  const BAD_CLASS = /^(f-|flagico$|css-|sc-|jsx-)|\d{4,}/;
  const ANCHOR = /-view$|-section$|^dialog$|^header$|-container$/;
  const cssStr = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, "\\$&"));
  const stableClasses = (el) => Array.from(el.classList).filter((c) => !TRANSIENT.test(c) && !BAD_CLASS.test(c));
  function part(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && !/\d{3,}/.test(el.id)) return "#" + el.id;
    let p = tag;
    const hook = el.getAttribute("data-hook");
    if (hook) p += `[data-hook="${cssStr(hook)}"]`;
    const cls = stableClasses(el);
    if (cls.length) p += cls.map((c) => "." + esc(c)).join("");
    return p;
  }
  function nth(el) {
    let i = 1;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) i++;
    return `:nth-child(${i})`;
  }
  const count = (s) => { try { return document.querySelectorAll(s).length; } catch (e) { return 0; } };
  const isAnchor = (el) => !!el.id || Array.from(el.classList).some((c) => ANCHOR.test(c));
  // "La misma parte" en general: si hay varias iguales (filas de jugadores, botones con la misma clase),
  // la regla vale para todas; "Solo esta" usa uniqueSelector.
  function genericSelector(el) {
    let p = part(el);
    if (p === el.tagName.toLowerCase()) p += nth(el);          // etiqueta sola (un <button>, un <span>): por su posición
    let s = p, anchored = isAnchor(el) || p[0] === "#";
    for (let cur = el.parentElement, n = 0; cur && cur !== document.body && cur !== document.documentElement && n < 14; cur = cur.parentElement, n++) {
      if (anchored && count(s) === 1) break;
      const cp = part(cur);
      if (cp === cur.tagName.toLowerCase()) continue;          // <div> sin clase: no aporta
      const cand = cp + " " + s;
      if (count(cand) < count(s) || (!anchored && isAnchor(cur))) s = cand;
      if (isAnchor(cur) || cp[0] === "#") anchored = true;
    }
    return s;
  }
  function uniqueSelector(el) {
    const parts = [];
    for (let cur = el; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      const p = part(cur);
      parts.unshift(p[0] === "#" ? p : p + nth(cur));
      const s = parts.join(" > ");
      if (p[0] === "#" || (isAnchor(cur) && count(s) === 1)) return s;
    }
    return "body > " + parts.join(" > ");
  }
  function labelOf(el) {
    const cls = stableClasses(el)[0];
    const hook = el.getAttribute("data-hook");
    let txt = (el.childElementCount === 0 ? el.textContent : el.getAttribute("title") || "") || "";
    txt = txt.trim().replace(/\s+/g, " ").slice(0, 18);
    return el.tagName.toLowerCase() + (cls ? "." + cls : hook ? `[${hook}]` : "") + (txt ? ` "${txt}"` : "");
  }

  // ───────────────────────── UI del editor (en un shadow root: la interfaz no la afecta ni ella a la interfaz)
  let host = null, root = null, panel = null, hoverBox = null, selBox = null;
  let dragFlag = false;
  let editing = false;
  let sel = null;            // { el, key, unique }
  let hoverBase = null, depth = 0, hoverEl = null;
  let raf = 0;

  const CSS_UI = `
  :host{all:initial}
  *{box-sizing:border-box;font-family:"Segoe UI",Roboto,Arial,sans-serif}
  .box{position:fixed;pointer-events:none;border:2px dashed var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);display:none;z-index:1}
  .box.sel{border-style:solid;background:none;z-index:2}
  .box .tag{position:absolute;left:-2px;bottom:100%;background:var(--c);color:#000;font-size:11px;padding:1px 5px;white-space:nowrap;border-radius:3px 3px 0 0;max-width:340px;overflow:hidden;text-overflow:ellipsis}
  .box.sel .tag{top:100%;bottom:auto;border-radius:0 0 3px 3px}
  .h{position:absolute;width:10px;height:10px;background:#fff;border:2px solid var(--c);pointer-events:auto;border-radius:2px}
  .h[data-d=nw]{left:-6px;top:-6px;cursor:nwse-resize}.h[data-d=se]{right:-6px;bottom:-6px;cursor:nwse-resize}
  .h[data-d=ne]{right:-6px;top:-6px;cursor:nesw-resize}.h[data-d=sw]{left:-6px;bottom:-6px;cursor:nesw-resize}
  .h[data-d=n]{left:calc(50% - 5px);top:-6px;cursor:ns-resize}.h[data-d=s]{left:calc(50% - 5px);bottom:-6px;cursor:ns-resize}
  .h[data-d=e]{right:-6px;top:calc(50% - 5px);cursor:ew-resize}.h[data-d=w]{left:-6px;top:calc(50% - 5px);cursor:ew-resize}
  .mv{position:absolute;inset:6px;pointer-events:auto;cursor:move}
  .panel{position:fixed;width:280px;max-height:calc(100vh - 20px);overflow:auto;pointer-events:auto;background:#1b1f24;color:#e6e6e6;border:1px solid #3a4048;border-radius:8px;box-shadow:0 8px 30px #000a;font-size:12px;z-index:3;user-select:none}
  .panel::-webkit-scrollbar{width:8px}.panel::-webkit-scrollbar-thumb{background:#3a4048;border-radius:4px}
  .hd{display:flex;align-items:center;gap:6px;padding:7px 9px;background:#252a31;border-bottom:1px solid #3a4048;cursor:move;position:sticky;top:0;z-index:1}
  .hd b{flex:1;font-size:13px}
  .bd{padding:8px 9px;display:flex;flex-direction:column;gap:7px}
  .muted{color:#9aa3ad;line-height:1.4}
  .sel-name{font-family:Consolas,monospace;font-size:11px;color:#8fd3ff;word-break:break-all;background:#11151a;padding:4px 6px;border-radius:4px}
  .row{display:flex;align-items:center;gap:6px}
  .row>label{width:74px;flex:none;color:#b9c2cc}
  .row input[type=number]{width:62px;background:#11151a;color:#fff;border:1px solid #3a4048;border-radius:4px;padding:3px 4px;font-size:12px}
  .row input[type=range]{flex:1;min-width:0;accent-color:var(--c)}
  .row input[type=color]{width:34px;height:22px;padding:0;border:1px solid #3a4048;border-radius:4px;background:none;cursor:pointer}
  .row input[type=checkbox]{accent-color:var(--c)}
  .row .v{width:38px;text-align:right;color:#9aa3ad;font-variant-numeric:tabular-nums}
  .row select{flex:1;background:#11151a;color:#fff;border:1px solid #3a4048;border-radius:4px;padding:3px}
  .sec{font-weight:600;color:#fff;margin-top:3px;border-top:1px solid #2c3239;padding-top:7px}
  button{background:#2f3640;color:#e6e6e6;border:1px solid #444c57;border-radius:5px;padding:4px 8px;font-size:12px;cursor:pointer}
  button:hover{background:#3b444f}button.pri{background:#2a6f97;border-color:#2a6f97}button.pri:hover{background:#3682ad}
  button.red{background:#6b2a2a;border-color:#7b3333}button.red:hover{background:#843535}
  .btns{display:flex;flex-wrap:wrap;gap:5px}
  .x{background:none;border:none;color:#9aa3ad;font-size:15px;padding:0 4px}
  .list{display:flex;flex-direction:column;gap:3px;max-height:150px;overflow:auto}
  .item{display:flex;align-items:center;gap:5px;background:#11151a;border-radius:4px;padding:3px 5px}
  .item span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;font-family:Consolas,monospace;font-size:11px}
  .item span:hover{color:#8fd3ff}.item i{font-style:normal;color:#6c7682;font-size:10px}
  textarea{width:100%;height:70px;background:#11151a;color:#ddd;border:1px solid #3a4048;border-radius:4px;font:11px Consolas,monospace;resize:vertical}
  .dis{opacity:.45;pointer-events:none}
  `;

  function buildUI() {
    if (host && host.isConnected) return;
    host = document.createElement(HOST_TAG);
    host.setAttribute("data-editorui", "");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483600;pointer-events:none;display:block";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS_UI}</style>
      <div class="box" id="hov"><div class="tag"></div></div>
      <div class="box sel" id="sel"><div class="mv"></div>${["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((d) => `<div class="h" data-d="${d}"></div>`).join("")}<div class="tag"></div></div>
      <div class="panel" id="panel"></div>`;
    hoverBox = root.getElementById("hov");
    selBox = root.getElementById("sel");
    panel = root.getElementById("panel");
    document.body.appendChild(host);
    applyColor();

    // arrastre del panel
    panel.addEventListener("pointerdown", (e) => {
      const hd = e.target.closest(".hd");
      if (!hd || e.target.closest("button")) return;
      const sx = e.clientX - store.panel.x, sy = e.clientY - store.panel.y;
      const mv = (ev) => { store.panel.x = ev.clientX - sx; store.panel.y = ev.clientY - sy; placePanel(); };
      const up = () => { window.removeEventListener("pointermove", mv, true); window.removeEventListener("pointerup", up, true); save(); };
      window.addEventListener("pointermove", mv, true);
      window.addEventListener("pointerup", up, true);
      e.preventDefault();
    });
    panel.addEventListener("input", onPanelInput);
    panel.addEventListener("change", onPanelChange);
    panel.addEventListener("click", onPanelClick);

    // mover / redimensionar desde el recuadro
    selBox.addEventListener("pointerdown", (e) => {
      if (!sel || !sel.el || !sel.el.isConnected) return;
      const h = e.target.closest(".h");
      const mv = e.target.closest(".mv");
      if (!h && !mv) return;
      e.preventDefault(); e.stopPropagation();
      startDrag(e, h ? h.dataset.d : "move");
    });
  }
  function applyColor() { if (host) host.style.setProperty("--c", hex6(app.variables.colorResaltado, "#4fc3f7")); }
  function placePanel() {
    if (!panel) return;
    const w = panel.offsetWidth || 280, h = Math.min(panel.offsetHeight || 200, innerHeight - 20);
    store.panel.x = Math.max(0, Math.min(innerWidth - w, store.panel.x));
    store.panel.y = Math.max(0, Math.min(innerHeight - Math.min(h, 60), store.panel.y));
    panel.style.left = store.panel.x + "px";
    panel.style.top = store.panel.y + "px";
  }

  // ───────────────────────── reglas de la parte elegida
  function ruleFor(create) {
    if (!sel) return null;
    let r = store.rules[sel.key];
    if (!r && create) {
      r = store.rules[sel.key] = { label: sel.label };
      const el = sel.el;
      if (el && el.isConnected) {
        const cs = getComputedStyle(el);
        if (cs.display === "inline") r.ib = true;                       // a un <span> no se le aplica translate/scale
        const pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
        if (pcs && /flex|grid/.test(pcs.display)) r.flex = true;
      }
    }
    return r;
  }
  function cleanRule(key) {
    const r = store.rules[key];
    if (!r) return;
    const meaningful = Object.keys(r).some((k) => !["label", "ib", "flex", "pos"].includes(k) && r[k] != null && r[k] !== false && r[k] !== "");
    if (!meaningful) delete store.rules[key];
  }
  function setVal(k, v) {
    const r = ruleFor(true);
    if (v === null || v === undefined || v === "" || (typeof v === "number" && !Number.isFinite(v))) delete r[k];
    else r[k] = v;
    if (k === "top" && v && sel.el && sel.el.isConnected && getComputedStyle(sel.el).position === "static") r.pos = true;
    cleanRule(sel.key);
    commit();
  }

  function select(el, keyOverride) {
    if (!el && !keyOverride) { sel = null; renderPanel(); return; }
    let key = keyOverride;
    let unique = false;
    if (!key) {
      key = genericSelector(el);
      // si ya hay una regla "solo esta" para este elemento, se sigue usando esa
      try {
        const u = uniqueSelector(el);
        if (store.rules[u] && !store.rules[key]) { key = u; unique = true; }
      } catch (e) {}
    } else {
      unique = key.includes(" > ");
    }
    sel = { el: el || null, key, unique, label: el ? labelOf(el) : (store.rules[key] && store.rules[key].label) || key };
    renderPanel();
  }

  // ───────────────────────── arrastre (mover / tamaño)
  function startDrag(e, dir) {
    const el = sel.el;
    pushHistory();
    const r = ruleFor(true);
    const R0 = el.getBoundingClientRect();
    const s = num(r.s) || 1;
    const x0 = num(r.x) || 0, y0 = num(r.y) || 0;
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    dragFlag = true;
    const mv = (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      let dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      moved = true;
      if (dir === "move") {
        if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }   // Shift: solo horizontal o vertical
        r.x = Math.round(x0 + dx); r.y = Math.round(y0 + dy);
        commit();
      } else {
        let L = R0.left, T = R0.top, Rr = R0.right, B = R0.bottom;
        if (dir.includes("w")) L = Math.min(R0.right - 4, R0.left + dx);
        if (dir.includes("e")) Rr = Math.max(R0.left + 4, R0.right + dx);
        if (dir.includes("n")) T = Math.min(R0.bottom - 4, R0.top + dy);
        if (dir.includes("s")) B = Math.max(R0.top + 4, R0.bottom + dy);
        if (dir.includes("w") || dir.includes("e")) r.w = Math.round((Rr - L) / s);
        if (dir.includes("n") || dir.includes("s")) r.h = Math.round((B - T) / s);
        commit();
        // el layout puede correr la parte al cambiarle el tamaño (cosas centradas): se compensa
        // para que el borde que no se arrastra quede quieto
        const R = el.getBoundingClientRect();
        const fixL = dir.includes("w") ? L : R0.left, fixT = dir.includes("n") ? T : R0.top;
        r.x = Math.round((num(r.x) || 0) + (fixL - R.left));
        r.y = Math.round((num(r.y) || 0) + (fixT - R.top));
        commit();
      }
      updateBoxes();
      syncInputs();
    };
    const up = (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      window.removeEventListener("pointermove", mv, true);
      window.removeEventListener("pointerup", up, true);
      dragFlag = false;
      if (!moved) {
        history.pop();
        // click sin arrastrar sobre la parte elegida: se elige lo que hay debajo (una parte de adentro)
        depth = 0;
        const under = pageTarget(ev.clientX, ev.clientY);
        if (under && under !== el) { cleanRule(sel.key); commit(); select(under); return; }
      }
      cleanRule(sel.key);
      commit();
      syncInputs();
    };
    window.addEventListener("pointermove", mv, true);
    window.addEventListener("pointerup", up, true);
  }

  // ───────────────────────── panel
  const SLIDERS = {
    s: { min: 0.2, max: 3, step: 0.05, def: 1, fmt: (v) => v.toFixed(2) + "x" },
    op: { min: 0, max: 1, step: 0.05, def: 1, fmt: (v) => Math.round(v * 100) + "%" },
    hue: { min: -180, max: 180, step: 1, def: 0, fmt: (v) => v + "°" },
    br: { min: 0, max: 3, step: 0.05, def: 1, fmt: (v) => Math.round(v * 100) + "%" },
    sat: { min: 0, max: 3, step: 0.05, def: 1, fmt: (v) => Math.round(v * 100) + "%" },
    bgA: { min: 0, max: 1, step: 0.05, def: 1, fmt: (v) => Math.round(v * 100) + "%" },
  };
  const NUMS = ["x", "y", "w", "h", "fs", "rad", "bw"];
  const COLORS = { bg: "backgroundColor", fg: "color", bc: "borderTopColor" };
  const FONTS = ["", "Arial", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Times New Roman", "Courier New", "Consolas", "Impact", "Comic Sans MS", "Segoe UI"];

  const slider = (k, label) => {
    const o = SLIDERS[k];
    return `<div class="row"><label>${label}</label><input type="range" data-k="${k}" min="${o.min}" max="${o.max}" step="${o.step}"><span class="v" data-v="${k}"></span></div>`;
  };
  const numIn = (k, label, ph, k2, ph2) =>
    `<div class="row"><label>${label}</label><input type="number" data-k="${k}" placeholder="${ph}">${k2 ? `<input type="number" data-k="${k2}" placeholder="${ph2}">` : ""}</div>`;
  const colorIn = (k, label, extra) =>
    `<div class="row"><label>${label}</label><input type="checkbox" data-on="${k}" title="Usar este color"><input type="color" data-k="${k}">${extra || ""}</div>`;

  function renderPanel() {
    if (!panel) return;
    const list = listHtml();

    let body;
    if (!sel) {
      body = `<div class="muted">Pasá el mouse por cualquier parte de la interfaz y hacé <b>click</b> para elegirla.<br>
        <b>Rueda</b>: elegir el contenedor de afuera (padre) o volver.<br>
        <b>Esc</b> o la tecla del editor: salir.</div>`;
    } else {
      const n = count(sel.key);
      const live = sel.el && sel.el.isConnected;
      body = `
        <div class="sel-name" title="${escHtml(sel.key)}">${escHtml(sel.label)}</div>
        <div class="row"><span class="muted" style="flex:1">${live ? (n > 1 ? `Afecta a <b>${n}</b> partes iguales` : "Afecta solo a esta parte") : "No está en esta pantalla"}</span>
          ${live ? `<label style="width:auto;display:flex;gap:4px;align-items:center"><input type="checkbox" data-only ${sel.unique ? "checked" : ""}>Solo esta</label>` : ""}</div>
        <div class="btns"><button data-act="parent" ${live ? "" : "disabled"}>⬆ Padre</button><button data-act="child" ${live && sel.el.firstElementChild ? "" : "disabled"}>⬇ Hijo</button><button data-act="reset" class="red">Restablecer</button></div>
        <div class="sec">Posición y tamaño</div>
        ${numIn("x", "Mover X/Y", "0", "y", "0")}
        ${numIn("w", "Ancho/Alto", "auto", "h", "auto")}
        ${slider("s", "Escala")}
        <div class="sec">Colores</div>
        ${colorIn("bg", "Fondo")}
        ${slider("bgA", "Opac. fondo")}
        ${colorIn("fg", "Texto", `<label style="width:auto;display:flex;gap:3px;align-items:center" title="También el texto de las partes de adentro"><input type="checkbox" data-k="fgAll">adentro</label>`)}
        ${colorIn("bc", "Borde")}
        ${numIn("bw", "Grosor/Radio", "0", "rad", "0")}
        ${slider("op", "Opacidad")}
        ${slider("hue", "Tono")}
        ${slider("br", "Brillo")}
        ${slider("sat", "Saturación")}
        <div class="sec">Letra y otros</div>
        ${numIn("fs", "Tamaño letra", "auto")}
        <div class="row"><label>Fuente</label><select data-k="ff">${FONTS.map((f) => `<option value="${f}">${f || "(original)"}</option>`).join("")}</select></div>
        <div class="row"><label>Ocultar</label><input type="checkbox" data-k="hide"><label style="width:auto">Al frente</label><input type="checkbox" data-k="top"></div>`;
    }
    panel.innerHTML = `
      <div class="hd"><b>🎨 Editor de interfaz</b><button class="x" data-act="close" title="Cerrar (Esc)">✕</button></div>
      <div class="bd">
        ${body}
        <div class="sec">Partes cambiadas</div>
        <div data-list>${list}</div>
        <div class="btns"><button data-act="undo">↶ Deshacer</button><button data-act="copy">Copiar config</button><button data-act="paste">Pegar config</button><button data-act="resetall" class="red">Todo original</button></div>
        <div data-pastebox style="display:none"><textarea placeholder="Pegá acá la config que te pasaron"></textarea><div class="btns" style="margin-top:4px"><button class="pri" data-act="import">Aplicar</button></div></div>
        ${app.variables.aplicarCambios === false ? `<div class="muted" style="color:#ffb74d">"aplicarCambios" está apagado en Ajustes: no se ve ningún cambio.</div>` : ""}
      </div>`;
    syncInputs();
    placePanel();
  }
  function listHtml() {
    const keys = Object.keys(store.rules);
    if (!keys.length) return `<div class="muted">Todavía no cambiaste nada.</div>`;
    return `<div class="list">${keys.map((k) => {
      const n = count(k);
      return `<div class="item"><span data-pick="${encodeURIComponent(k)}" title="${escHtml(k)}">${escHtml(store.rules[k].label || k)}</span><i>${n ? n + "×" : "no está acá"}</i><button class="x" data-del="${encodeURIComponent(k)}" title="Restablecer">✕</button></div>`;
    }).join("")}</div>`;
  }
  function escHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // pone en los controles los valores de la regla (o los del elemento, para los colores)
  function syncInputs() {
    if (!panel || !sel) return;
    const r = store.rules[sel.key] || {};
    const el = sel.el && sel.el.isConnected ? sel.el : null;
    const cs = el ? getComputedStyle(el) : null;
    const active = root.activeElement;
    panel.querySelectorAll("[data-k]").forEach((inp) => {
      if (inp === active && inp.type !== "range") return;      // no pisar lo que se está escribiendo
      const k = inp.dataset.k;
      if (SLIDERS[k]) {
        const v = num(r[k]) != null ? r[k] : SLIDERS[k].def;
        inp.value = v;
        const out = panel.querySelector(`[data-v="${k}"]`);
        if (out) out.textContent = SLIDERS[k].fmt(+v);
      } else if (NUMS.includes(k)) {
        inp.value = num(r[k]) != null ? r[k] : "";
        if (el && (k === "w" || k === "h")) inp.placeholder = Math.round(k === "w" ? el.offsetWidth || el.getBoundingClientRect().width : el.offsetHeight || el.getBoundingClientRect().height);
        if (cs && k === "fs") inp.placeholder = Math.round(parseFloat(cs.fontSize)) || "auto";
        if (cs && k === "rad") inp.placeholder = Math.round(parseFloat(cs.borderTopLeftRadius)) || 0;
        if (cs && k === "bw") inp.placeholder = Math.round(parseFloat(cs.borderTopWidth)) || 0;
      } else if (COLORS[k]) {
        inp.value = r[k] || (cs && toHex(cs[COLORS[k]])) || (k === "fg" ? "#ffffff" : "#000000");
      } else if (inp.type === "checkbox") {
        inp.checked = !!r[k];
      } else if (inp.tagName === "SELECT") {
        inp.value = r[k] || "";
      }
    });
    panel.querySelectorAll("[data-on]").forEach((cb) => { cb.checked = !!r[cb.dataset.on]; });
  }

  let inputGesture = false;
  function onPanelInput(e) {
    const t = e.target;
    if (!sel) return;
    if (!inputGesture) { pushHistory(); inputGesture = true; }
    if (t.dataset.on) {                                         // checkbox de un color
      const k = t.dataset.on;
      const c = panel.querySelector(`input[type=color][data-k="${k}"]`);
      setVal(k, t.checked ? c.value : null);
      if (!t.checked && k === "bc") setVal("bw", null);
    } else if (t.dataset.k) {
      const k = t.dataset.k;
      if (SLIDERS[k]) {
        const v = +t.value;
        setVal(k, v === SLIDERS[k].def ? null : v);
        const out = panel.querySelector(`[data-v="${k}"]`);
        if (out) out.textContent = SLIDERS[k].fmt(v);
        if (k === "bgA" && !store.rules[sel.key]?.bg) {           // opacidad del fondo sin color elegido: se usa el actual
          const c = panel.querySelector(`input[type=color][data-k="bg"]`);
          setVal("bg", c.value);
          const on = panel.querySelector(`[data-on="bg"]`); if (on) on.checked = true;
        }
      } else if (NUMS.includes(k)) {
        setVal(k, t.value === "" ? null : Math.round(+t.value));
        if (k === "bw" && t.value !== "" && !store.rules[sel.key]?.bc) {
          const c = panel.querySelector(`input[type=color][data-k="bc"]`);
          setVal("bc", c.value);
          const on = panel.querySelector(`[data-on="bc"]`); if (on) on.checked = true;
        }
      } else if (COLORS[k]) {
        setVal(k, t.value);
        const on = panel.querySelector(`[data-on="${k}"]`); if (on) on.checked = true;
      } else if (t.type === "checkbox") {
        setVal(k, t.checked || null);
      } else if (t.tagName === "SELECT") {
        setVal(k, t.value || null);
      }
    }
    updateBoxes();
    refreshList();
  }
  function onPanelChange(e) {
    inputGesture = false;
    const t = e.target;
    if (t.hasAttribute("data-only") && sel && sel.el && sel.el.isConnected) {
      pushHistory();
      const from = sel.key;
      const to = t.checked ? uniqueSelector(sel.el) : genericSelector(sel.el);
      if (from !== to) {
        if (store.rules[from]) { store.rules[to] = Object.assign({}, store.rules[from], store.rules[to] || {}); delete store.rules[from]; }
        sel.key = to;
      }
      sel.unique = t.checked;
      commit();
      renderPanel();
    }
  }
  function onPanelClick(e) {
    const b = e.target.closest("[data-act],[data-pick],[data-del]");
    if (!b) return;
    if (b.dataset.pick) {
      const k = decodeURIComponent(b.dataset.pick);
      let el = null; try { el = document.querySelector(k); } catch (err) {}
      select(el, k);
      if (sel) sel.label = (store.rules[k] && store.rules[k].label) || sel.label;
      renderPanel();
      return;
    }
    if (b.dataset.del) {
      pushHistory();
      const k = decodeURIComponent(b.dataset.del);
      delete store.rules[k];
      commit(); renderPanel();
      return;
    }
    switch (b.dataset.act) {
      case "close": setEditing(false); break;
      case "parent": goParent(); break;
      case "child": if (sel && sel.el && sel.el.firstElementChild) select(sel.el.firstElementChild); break;
      case "reset": resetSelected(); break;
      case "undo": undo(); break;
      case "resetall":
        if (!Object.keys(store.rules).length) break;
        if (b.dataset.sure) { pushHistory(); store.rules = {}; commit(); renderPanel(); app.toast("Interfaz original (Ctrl+Z para deshacer)", { duration: 2000 }); }
        else { b.dataset.sure = "1"; b.textContent = "¿Seguro? click otra vez"; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Todo original"; } }, 3000); }
        break;
      case "copy": {
        const txt = JSON.stringify({ editorUI: 1, rules: store.rules });
        const done = () => app.toast("Config copiada: pasala y la otra persona la pega con \"Pegar config\"", { duration: 2500 });
        try { navigator.clipboard.writeText(txt).then(done, () => showText(txt)); } catch (err) { showText(txt); }
        break;
      }
      case "paste": {
        const box = panel.querySelector("[data-pastebox]");
        box.style.display = box.style.display === "none" ? "block" : "none";
        if (box.style.display === "block") box.querySelector("textarea").focus();
        break;
      }
      case "import": {
        const txt = panel.querySelector("[data-pastebox] textarea").value;
        try {
          const o = JSON.parse(txt);
          const rules = o && o.rules && typeof o.rules === "object" ? o.rules : null;
          if (!rules) throw new Error("sin reglas");
          pushHistory();
          for (const k in rules) {
            try { document.querySelector(k); } catch (err) { continue; }   // selector roto: afuera
            if (rules[k] && typeof rules[k] === "object") store.rules[k] = sanitize(rules[k]);
          }
          commit(); renderPanel();
          app.toast("Config aplicada (Ctrl+Z para deshacer)", { duration: 2000 });
        } catch (err) { app.toast("Eso no es una config del Editor de interfaz", { duration: 2000 }); }
        break;
      }
    }
  }
  function showText(txt) {
    const box = panel.querySelector("[data-pastebox]");
    box.style.display = "block";
    const ta = box.querySelector("textarea");
    ta.value = txt; ta.focus(); ta.select();
    app.toast("Copiá el texto del cuadro (Ctrl+C)", { duration: 2000 });
  }
  // config pegada: solo los campos conocidos y con el tipo que corresponde (es CSS: nada de texto libre raro)
  function sanitize(r) {
    const o = {};
    for (const k of ["x", "y", "w", "h", "s", "op", "hue", "br", "sat", "bgA", "fs", "rad", "bw"]) if (num(r[k]) != null) o[k] = r[k];
    for (const k of ["bg", "fg", "bc"]) if (typeof r[k] === "string" && /^#[0-9a-f]{6}$/i.test(r[k])) o[k] = r[k];
    for (const k of ["hide", "top", "pos", "ib", "flex", "fgAll"]) if (r[k] === true) o[k] = true;
    if (typeof r.ff === "string" && FONTS.includes(r.ff)) o.ff = r.ff;
    if (typeof r.label === "string") o.label = r.label.slice(0, 80);
    return o;
  }
  function refreshList() {
    // solo la lista (redibujar todo el panel cortaría el arrastre de un slider)
    const box = panel && panel.querySelector("[data-list]");
    if (box) box.innerHTML = listHtml();
  }
  function resetSelected() {
    if (!sel) return;
    if (!store.rules[sel.key]) return;
    pushHistory();
    delete store.rules[sel.key];
    commit(); renderPanel();
  }
  function goParent() {
    if (!sel || !sel.el) return;
    const p = sel.el.parentElement;
    if (p && p !== document.body && p !== document.documentElement) select(p);
  }

  // ───────────────────────── recuadros
  function placeBox(box, el, text) {
    if (!el || !el.isConnected) { box.style.display = "none"; return; }
    const R = el.getBoundingClientRect();
    if (!R.width && !R.height) { box.style.display = "none"; return; }
    box.style.display = "block";
    box.style.left = R.left + "px"; box.style.top = R.top + "px";
    box.style.width = R.width + "px"; box.style.height = R.height + "px";
    const tag = box.querySelector(".tag");
    if (tag.textContent !== text) tag.textContent = text;
  }
  function updateBoxes() {
    if (!editing) return;
    placeBox(selBox, sel && sel.el, sel ? sel.label + `  ${Math.round(sel.el && sel.el.isConnected ? sel.el.getBoundingClientRect().width : 0)}×${Math.round(sel.el && sel.el.isConnected ? sel.el.getBoundingClientRect().height : 0)}` : "");
    const showHover = hoverEl && (!sel || hoverEl !== sel.el) && !dragging();
    placeBox(hoverBox, showHover ? hoverEl : null, hoverEl ? labelOf(hoverEl) + (depth ? `  (padre ${depth})` : "") : "");
  }
  const dragging = () => dragFlag;
  function loop() {
    raf = 0;
    if (!editing) return;
    if (sel && sel.el && !sel.el.isConnected) {
      // React redibujó la parte: se busca de nuevo con el mismo selector
      let el = null; try { el = document.querySelector(sel.key); } catch (e) {}
      sel.el = el;
    }
    if (mouse && !down && !dragFlag) { hoverAt(mouse.x, mouse.y); mouse = null; }
    updateBoxes();
    raf = requestAnimationFrame(loop);
  }

  // ───────────────────────── eventos mientras se edita
  const isOurs = (e) => e.composedPath && e.composedPath().includes(host);
  const overPanel = (e) => !!(panel && e.composedPath && e.composedPath().includes(panel));
  // Lo que hay en (x, y), también las partes que no reciben el mouse (el marcador tiene pointer-events:none):
  // por un instante todo recibe el mouse. La capa de dibujo de plugins de arriba de la cancha se saltea.
  let forceStyle = null;
  const pageTarget = (x, y) => {
    if (!forceStyle) {
      forceStyle = document.createElement("style");
      forceStyle.textContent = "*:not(" + HOST_TAG + "){pointer-events:auto!important}";
    }
    document.head.appendChild(forceStyle);
    let stack = [];
    try { stack = document.elementsFromPoint(x, y); } finally { forceStyle.remove(); }
    const cand = stack.filter((el) => el !== host && el !== document.documentElement && el !== document.body &&
      !(el.classList && el.classList.contains("plugin-overlay")));
    // una capa transparente que no recibe el mouse (la franja del marcador, de lado a lado) no tapa lo de abajo
    for (const el of cand) if (getComputedStyle(el).pointerEvents !== "none" || paints(el)) return el;
    return cand[0] || null;
  };
  const alpha = (c) => { const m = String(c).match(/rgba?\([^)]*?([\d.]+)\)$/); return /^rgba/.test(c) && m ? +m[1] : c === "transparent" ? 0 : 1; };
  function paints(el) {
    if (/^(canvas|img|svg|video|input|button|select|textarea)$/i.test(el.tagName)) return true;
    const cs = getComputedStyle(el);
    if (alpha(cs.backgroundColor) > 0 || cs.backgroundImage !== "none") return true;
    if (parseFloat(cs.borderTopWidth) > 0 && alpha(cs.borderTopColor) > 0) return true;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  }
  function hoverAt(x, y) {
    const base = pageTarget(x, y);
    if (base !== hoverBase) { hoverBase = base; depth = 0; }
    let el = base;
    for (let i = 0; i < depth && el && el.parentElement && el.parentElement !== document.body; i++) el = el.parentElement;
    hoverEl = el;
  }
  let down = null;
  let mouse = null;          // última posición del mouse sobre la interfaz: el resaltado se calcula una vez por cuadro
  function onMove(e) {
    if (!editing || down || dragFlag) return;
    const t = e.composedPath ? e.composedPath()[0] : null;
    if (overPanel(e) || (t && t.classList && t.classList.contains("h"))) { hoverEl = null; mouse = null; return; }
    mouse = { x: e.clientX, y: e.clientY };
  }
  function onDown(e) {
    if (!editing || isOurs(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.button !== 0) return;
    hoverAt(e.clientX, e.clientY);
    down = { x: e.clientX, y: e.clientY, el: hoverEl };
  }
  function onUp(e) {
    if (!editing || isOurs(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (down && down.el) select(down.el);
    down = null;
  }
  function block(e) {
    if (!editing || isOurs(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
  }
  function onWheel(e) {
    if (!editing || overPanel(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!hoverBase) return;
    if (e.deltaY < 0) {
      let el = hoverBase, n = 0;
      for (; n < depth + 1 && el.parentElement && el.parentElement !== document.body; n++) el = el.parentElement;
      depth = n;
    } else depth = Math.max(0, depth - 1);
    hoverAt(e.clientX, e.clientY);
  }
  function onKey(e) {
    if (!editing) return;
    const path = e.composedPath ? e.composedPath() : [];
    const inner = path[0];
    // escribiendo en el panel: la tecla es del campo, no del juego ni de otros atajos
    if (path.includes(host) && inner && (inner.tagName === "INPUT" || inner.tagName === "TEXTAREA" || inner.tagName === "SELECT")) {
      if (e.key === "Escape") inner.blur();
      e.stopPropagation();
      return;
    }
    if (e.type !== "keydown") return;
    const toggleKeys = app.variables.teclas;
    if (Array.isArray(toggleKeys) && toggleKeys.includes(e.code)) return;   // la maneja addHotkey
    let handled = true;
    const r = () => ruleFor(true);
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "Escape") { if (sel) select(null); else setEditing(false); }
    else if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) undo();
    else if (!sel) handled = false;
    else if (e.key.startsWith("Arrow")) {
      if (!e.repeat || !nudging) { pushHistory(); nudging = true; }
      const rr = r();
      if (e.key === "ArrowLeft") rr.x = (num(rr.x) || 0) - step;
      if (e.key === "ArrowRight") rr.x = (num(rr.x) || 0) + step;
      if (e.key === "ArrowUp") rr.y = (num(rr.y) || 0) - step;
      if (e.key === "ArrowDown") rr.y = (num(rr.y) || 0) + step;
      cleanRule(sel.key); commit(); syncInputs();
    } else if (e.key === "Delete" || e.key === "Backspace") resetSelected();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  let nudging = false;
  const onKeyUp = (e) => { if (e.key && e.key.startsWith("Arrow")) nudging = false; if (editing) onKey(e); };

  const LISTEN = [
    ["pointermove", onMove], ["pointerdown", onDown], ["pointerup", onUp],
    ["mousedown", block], ["mouseup", block], ["click", block], ["dblclick", block], ["contextmenu", block],
    ["touchstart", block], ["auxclick", block],
  ];
  function setEditing(on) {
    on = !!on;
    if (on === editing) return;
    editing = on;
    if (on) {
      buildUI();
      host.style.display = "block";
      LISTEN.forEach(([t, f]) => window.addEventListener(t, f, true));
      window.addEventListener("wheel", onWheel, { capture: true, passive: false });
      document.documentElement.style.setProperty("cursor", "crosshair", "important");
      renderPanel();
      raf = requestAnimationFrame(loop);
    } else {
      LISTEN.forEach(([t, f]) => window.removeEventListener(t, f, true));
      window.removeEventListener("wheel", onWheel, { capture: true });
      document.documentElement.style.removeProperty("cursor");
      if (host) host.style.display = "none";
      cancelAnimationFrame(raf); raf = 0;
      sel = null; hoverEl = hoverBase = null; down = null; mouse = null;
      save();
    }
  }
  const toggle = () => setEditing(!editing);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("editorui:toggle", toggle);
  const onResize = () => placePanel();
  window.addEventListener("resize", onResize);

  // ───────────────────────── conexión con el cliente
  const offs = [];
  try { offs.push(app.addHotkey("teclas", toggle)); } catch (e) { console.error("[EditorUI] tecla:", e); }

  let removeButtons = [], buttonsOn = null;
  function syncButtons() {
    const want = app.variables.botonUI !== false;
    if (want === buttonsOn) return;
    buttonsOn = want;
    removeButtons.forEach((f) => { try { f(); } catch (e) {} });
    removeButtons = [];
    if (want && typeof app.addButton === "function") {
      for (const place of ["roomList", "game"]) {
        try { removeButtons.push(app.addButton({ place, label: "🎨 UI", title: "Editor de interfaz (mover, tamaño, colores)", onClick: toggle })); }
        catch (e) { console.error("[EditorUI] botón:", e); }
      }
    }
  }
  syncButtons();

  try {
    offs.push(app.addChatCommand("ui", (args) => {
      const a = String(args[0] || "").toLowerCase();
      if (a === "reset") {
        pushHistory();
        store.rules = {};
        commit();
        if (editing) renderPanel();
        app.notice("Editor de interfaz: todo volvió a como era (abrí el editor y Ctrl+Z para deshacer).");
      } else if (a === "help" || a === "ayuda") {
        app.notice("/ui → abre o cierra el editor · /ui reset → interfaz original");
      } else toggle();
    }, { description: "Editor de interfaz: /ui abre o cierra · /ui reset vuelve todo a como era" }));
  } catch (e) { console.error("[EditorUI] /ui:", e); }

  // variables cambiadas en Ajustes
  let lastApply = app.variables.aplicarCambios, lastColor = app.variables.colorResaltado;
  const poll = setInterval(() => {
    const v = app.variables;
    if (v.aplicarCambios !== lastApply) { lastApply = v.aplicarCambios; commit(); if (editing) renderPanel(); }
    if (v.colorResaltado !== lastColor) { lastColor = v.colorResaltado; applyColor(); }
    syncButtons();
    if (styleEl && !styleEl.isConnected) commit();
  }, 500);

  commit();

  return () => {
    setEditing(false);
    clearInterval(poll);
    clearTimeout(saveTimer);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("editorui:toggle", toggle);
    window.removeEventListener("resize", onResize);
    offs.forEach((f) => { try { typeof f === "function" && f(); } catch (e) {} });
    removeButtons.forEach((f) => { try { f(); } catch (e) {} });
    if (host) host.remove();
    if (styleEl) styleEl.remove();
  };
};

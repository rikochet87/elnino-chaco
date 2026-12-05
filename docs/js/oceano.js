/* "El Niño de este año": ONI (promedio de 3 meses) del episodio actual sobre los Niños de 1997-98 y
 * 2015-16, más la serie semanal de Niño 3.4 (NOAA OISST) hasta el último día disponible, animada. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const I = window.I18N, T = I.T;
  const W = 640, H = 350, M = { izq: 44, der: 86, arr: 40, aba: 60 };
  const Y0 = -0.5;
  const DURACION = 4200; // ms de la animación de la serie semanal
  const reducido = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (v) => (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString(I.locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " °C";
  const fechaCorta = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString(I.locale(), { day: "numeric", month: "short", timeZone: "UTC" });
  let animacion = null;

  function el(tag, attrs, padre, texto) {
    const n = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
    if (texto !== undefined) n.textContent = texto;
    if (padre) padre.appendChild(n);
    return n;
  }

  // Serie semanal válida y del episodio en curso (si no, el gráfico queda como antes: solo ONI)
  function serieDiaria(pacifico, inicio) {
    const s = pacifico && Array.isArray(pacifico.serie) ? pacifico.serie : [];
    return s.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.fecha) && Number.isFinite(p.nino34) && Number(p.fecha.slice(0, 4)) >= inicio);
  }

  // Posición en la ventana del ONI: el índice 0 es marzo–mayo, centrado a mediados de abril del año de inicio
  function indiceFecha(iso, inicio) {
    const [a, m, d] = iso.split("-").map(Number);
    return (a - inicio) * 12 + (m - 4) + (d - 15) / 30.5;
  }

  function dibujar(svg, datos, serie) {
    if (animacion) cancelAnimationFrame(animacion), (animacion = null);
    const n = datos.ventana.length;
    const act = datos.episodios.find((e) => e.actual);
    const inicio = Number(act.nombre.slice(0, 4));
    const todos = datos.episodios.flatMap((e) => e.valores).concat(serie.map((p) => p.nino34)).filter((v) => v !== null);
    const Y1 = Math.max(3, Math.ceil(Math.max(...todos) + 0.3));
    const x = (i) => M.izq + (i / (n - 1)) * (W - M.izq - M.der);
    const y = (v) => M.arr + ((Y1 - v) / (Y1 - Y0)) * (H - M.arr - M.aba);
    const camino = (pts) => pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const curva = (vals) => camino(vals.map((v, i) => (v === null ? null : [x(i), y(v)])).filter(Boolean));

    const eje = el("g", { class: "oni-eje" }, svg);
    for (let v = 0; v <= Y1; v++) {
      el("line", { x1: M.izq, x2: W - M.der, y1: y(v), y2: y(v) }, eje);
      el("text", { x: M.izq - 8, y: y(v) + 4, "text-anchor": "end" }, eje, v === 0 ? "0 °C" : "+" + v);
    }
    [0, 3, 6, 9, 12].forEach((i) => el("text", { x: x(i), y: H - M.aba + 22, "text-anchor": "middle" }, eje, I.abrev(datos.ventana[i])));

    el("line", { class: "oni-umbral", x1: M.izq, x2: W - M.der, y1: y(0.5), y2: y(0.5) }, svg);
    el("text", { x: W - M.der + 6, y: y(0.5) + 4, fill: "#A9B8C7", "font-size": 12 }, svg, T("oni.umbral"));

    // Episodios de referencia, con etiquetas al final separadas si quedan muy cerca
    const refs = datos.episodios.filter((e) => !e.actual);
    const ult = n - 1;
    const pos = refs.map((e) => y(e.valores[ult]) + 4).sort((a, b) => a - b);
    for (let k = 1; k < pos.length; k++) if (pos[k] - pos[k - 1] < 16) pos[k] = pos[k - 1] + 16;
    const orden = refs.map((e, k) => [k, y(e.valores[ult])]).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
    refs.forEach((e, k) => {
      const color = k === 0 ? "var(--referencia)" : "var(--referencia-2)";
      el("path", { class: "oni-ref", d: curva(e.valores), stroke: color }, svg);
      el("text", { class: "oni-etiqueta", x: x(ult) + 6, y: pos[orden.indexOf(k)], fill: color }, svg, e.nombre);
    });

    // ONI del episodio actual
    const linea = el("path", { class: "oni-actual", d: curva(act.valores) }, svg);
    const largo = linea.getTotalLength();
    linea.style.strokeDasharray = largo;
    linea.style.strokeDashoffset = reducido() ? 0 : largo;
    linea.classList.add("dibujar");
    const i = act.valores.map((v) => v !== null).lastIndexOf(true);
    const px = x(i), py = y(act.valores[i]);

    if (!serie.length) {
      el("circle", { class: "oni-pulso", cx: px, cy: py, r: 6 }, svg);
      el("circle", { class: "oni-punto", cx: px, cy: py, r: 6 }, svg);
      const hoy = el("g", { class: "oni-hoy" }, svg);
      el("text", { x: px, y: py - 18, "text-anchor": "middle", fill: "#fff", "font-size": 15, "font-weight": 600 }, hoy, T("oni.hoy") + " " + fmt(act.valores[i]));
      el("text", { x: px, y: py + 28, "text-anchor": "middle", fill: "#F3B3A3", "font-size": 12 }, hoy, act.nombre);
      return null;
    }

    el("circle", { class: "oni-punto", cx: px, cy: py, r: 5 }, svg);
    el("text", { class: "oni-hoy", x: px + 10, y: py + 4, "text-anchor": "start", fill: "#F3B3A3", "font-size": 12 }, svg,
      `ONI ${I.abrev(datos.ultimo.meses)} ${fmt(datos.ultimo.anom)}`);

    // Leyenda
    const ley = el("g", { class: "oni-leyenda" }, svg);
    const yl = H - 8;
    el("line", { x1: M.izq, x2: M.izq + 22, y1: yl - 4, y2: yl - 4, class: "oni-diario-muestra" }, ley);
    el("text", { x: M.izq + 28, y: yl }, ley, T("oni.ley-diario"));
    el("line", { x1: M.izq + 220, x2: M.izq + 242, y1: yl - 4, y2: yl - 4, class: "oni-actual-muestra" }, ley);
    el("text", { x: M.izq + 248, y: yl }, ley, T("oni.ley-oni"));

    // Serie semanal hasta hoy, animada como un recorrido en el tiempo
    const pts = serie.map((p) => [x(indiceFecha(p.fecha, inicio)), y(p.nino34)]);
    const diario = el("path", { class: "oni-diario", d: camino(pts) }, svg);
    const largoD = diario.getTotalLength();
    const acum = [0];
    for (let k = 1; k < pts.length; k++) acum.push(acum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    diario.style.strokeDasharray = largoD;
    const pulso = el("circle", { class: "diario-pulso", r: 7 }, svg);
    const cursor = el("circle", { class: "diario-cursor", r: 6 }, svg);
    const rotulo = el("g", { class: "diario-rotulo" }, svg);
    const rFecha = el("text", { "text-anchor": "middle", fill: "#F7C98B", "font-size": 12 }, rotulo);
    const rValor = el("text", { "text-anchor": "middle", fill: "#fff", "font-size": 15, "font-weight": 600 }, rotulo);

    function pintar(t) {
      const d = largoD * t;
      diario.style.strokeDashoffset = largoD - d;
      const p = diario.getPointAtLength(d);
      let k = acum.findIndex((a) => a >= d - 0.01);
      if (k < 0) k = pts.length - 1;
      const fin = t >= 1;
      cursor.setAttribute("cx", p.x); cursor.setAttribute("cy", p.y);
      pulso.setAttribute("cx", p.x); pulso.setAttribute("cy", p.y);
      pulso.classList.toggle("activo", fin);
      const ly = Math.max(M.arr - 2, p.y - 30);
      rFecha.setAttribute("x", Math.min(p.x, W - M.der - 10)); rFecha.setAttribute("y", ly - 16);
      rValor.setAttribute("x", Math.min(p.x, W - M.der - 10)); rValor.setAttribute("y", ly);
      rFecha.textContent = fin ? `${T("oni.hoy")} · ${fechaCorta(serie[k].fecha)}` : fechaCorta(serie[k].fecha);
      rValor.textContent = fmt(serie[k].nino34);
    }
    function reproducir() {
      if (animacion) cancelAnimationFrame(animacion);
      if (reducido()) { pintar(1); return; }
      const t0 = performance.now();
      const paso = (ahora) => {
        const t = Math.min(1, (ahora - t0) / DURACION);
        pintar(1 - Math.pow(1 - t, 2));
        animacion = t < 1 ? requestAnimationFrame(paso) : null;
      };
      animacion = requestAnimationFrame(paso);
    }
    pintar(reducido() ? 1 : 0);
    return reproducir;
  }

  function texto(datos, serie) {
    const act = datos.episodios.find((e) => e.actual);
    const i = act.valores.map((v) => v !== null).lastIndexOf(true);
    const v = act.valores[i];
    const comp = datos.episodios.filter((e) => !e.actual).map((e) => ({ nombre: e.nombre, r: e.valores[i] }));
    const supera = comp.filter((c) => v > c.r).map((c) => c.nombre);
    const [m1, m2] = datos.ultimo.meses.split("–").map(I.mesDeAbrev);
    const partes = [];
    if (serie.length) {
      const u = serie[serie.length - 1];
      partes.push(T("oni.diario", I.fechaLarga(u.fecha)));
      partes.push(T("oni.oficial", m1, m2, datos.ultimo.anio, fmt(v)));
    } else partes.push(T("oni.promedio", m1, m2, datos.ultimo.anio));
    if (supera.length === comp.length) partes.push(T("oni.supera-todos", supera));
    else if (supera.length) partes.push(T("oni.supera-algunos", supera));
    else partes.push(T("oni.comparable"));
    const valor = serie.length ? serie[serie.length - 1].nino34 : v;
    return { valor: fmt(valor), parrafo: partes.join(" ") };
  }

  async function json(ruta) {
    try {
      const r = await fetch(ruta, { cache: "no-cache" });
      return r.ok ? await r.json() : null;
    } catch (_) { return null; }
  }

  async function iniciar() {
    const caja = document.getElementById("oceano");
    if (!caja) return;
    const [datos, pacifico] = await Promise.all([json("data/oni.json"), json("data/pacifico.json")]);
    if (!datos) return; // sin datos del océano, la sección queda oculta
    const inicio = Number(datos.episodios.find((e) => e.actual).nombre.slice(0, 4));
    const serie = serieDiaria(pacifico, inicio);
    const boton = document.getElementById("oni-repetir");
    let reproducir = null, visto = false;
    const mostrar = () => {
      const t = texto(datos, serie);
      document.getElementById("oni-valor").textContent = t.valor;
      document.getElementById("oni-texto").textContent = t.parrafo;
      document.getElementById("oni-desc").textContent = T("oni.desc", datos.episodios[0].nombre, t.valor, datos.episodios.slice(1).map((e) => e.nombre));
      const svg = document.getElementById("grafico-oni");
      [...svg.children].forEach((n) => { if (n.id !== "oni-desc") n.remove(); });
      reproducir = dibujar(svg, datos, serie);
      if (boton) { boton.hidden = !reproducir || reducido(); boton.textContent = T("oni.repetir"); }
      if (reproducir && visto) reproducir();
    };
    caja.hidden = false;
    mostrar();
    if (boton) boton.addEventListener("click", () => reproducir && reproducir());
    // La animación arranca cuando el gráfico entra en pantalla
    if ("IntersectionObserver" in window) {
      const obs = new IntersectionObserver((es) => {
        if (es.some((e) => e.isIntersecting)) { visto = true; obs.disconnect(); if (reproducir) reproducir(); }
      }, { threshold: 0.4 });
      obs.observe(document.getElementById("grafico-oni"));
    } else { visto = true; if (reproducir) reproducir(); }
    document.addEventListener("idioma", mostrar);
  }

  iniciar();
})();

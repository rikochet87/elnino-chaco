/* Vista ciudadana: ficha de la zona elegida y mapa por tema. */
(function () {
  "use strict";
  const S = window.SIG;
  const I = window.I18N, T = I.T;
  const $ = (id) => document.getElementById(id);
  const ORDEN_TABS = ["precipitacion", "lluvia", "anegamiento", "dengue", "calor", "agua"];
  const POR_DEFECTO = "san-fernando";

  let horizonte = new URLSearchParams(location.search).get("vista") === "verano" ? "verano" : "dias";
  let lugarPronostico = null, interaccion = 0;
  let datos, indice, mapa, actual, tabActiva = horizonte === "dias" ? "precipitacion" : "lluvia";

  const tx = (es, en) => I.idioma === "es" ? es : en;

  // Nivel con medidor de 5 pasos: el mismo formato en todas las tarjetas
  function nivelHTML(modulo, d, rotulo) {
    const m = S.MODULOS[modulo];
    const k = m.clase(d), c = m.clases[k];
    const oscuro = ["#9E3A1A", "#D4793A"].includes(c.color);
    const extremos = modulo === "lluvia" ? [tx("Menos lluvia", "Less rain"), tx("Más lluvia", "More rain")] : [tx("Bajo", "Low"), tx("Alto", "High")];
    const pasos = m.clases.map((cl, i) => `<i class="${i === k ? "actual" : ""}" style="background:${cl.color}"></i>`).join("");
    return `<span class="nivel-texto"><small>${rotulo}</small><strong style="color:${oscuro ? "#7A2C13" : "#1B232C"}">${c.texto}</strong></span>` +
      `<span class="medidor" role="img" aria-label="${tx(`Nivel ${k + 1} de ${m.clases.length}`, `Level ${k + 1} of ${m.clases.length}`)}">${pasos}</span>` +
      `<span class="medidor-extremos" aria-hidden="true"><span>${extremos[0]}</span><span>${extremos[1]}</span></span>`;
  }

  const banda = (k) => (k >= 3 ? 2 : k === 2 ? 1 : 0);
  const TEXTOS_NIVEL = {
    dengue: [
      () => tx("Las condiciones son menos favorables que en otras zonas, pero el mosquito puede aparecer igual.", "Conditions are less favorable than elsewhere, but the mosquito can still appear."),
      () => tx("Condiciones intermedias para el mosquito. Conviene eliminar criaderos igual.", "Intermediate conditions for the mosquito. It is still worth removing breeding sites."),
      () => tx("Este verano el clima favorece mucho al mosquito. Revisá tu casa y el patio cada semana.", "This summer's weather strongly favors the mosquito. Check your home and yard every week."),
    ],
    calor: [
      () => tx("Menos calor húmedo que en otras zonas de la provincia.", "Less humid heat than other parts of the province."),
      () => tx("Habrá días de calor húmedo, en niveles intermedios para la provincia.", "Expect some humid-heat days, at intermediate levels for the province."),
      () => tx("Se esperan muchos días de calor húmedo y noches que no refrescan. Cuidá a personas mayores y bebés.", "Expect many humid-heat days and warm nights. Look after older people and babies."),
    ],
  };

  // Lo que conviene vigilar: indicadores en los dos niveles más altos
  function destacados(d, depto) {
    $("verano-resumen-titulo").textContent = tx(`Lo más importante en ${depto} este verano`, `What matters most in ${depto} this summer`);
    const M = S.MODULOS;
    const items = [
      ["lluvia", tx("Lluvia", "Rain"), tx("Limpiá canaletas y desagües antes de diciembre.", "Clear gutters and drains before December.")],
      ["anegamiento", tx("Caminos rurales", "Rural roads"), tx("Tené reservas por si se corta el camino.", "Keep supplies in case roads are cut.")],
      ["dengue", tx("Dengue", "Dengue"), tx("Vaciá y tapá todo lo que junte agua.", "Empty and cover anything that holds water.")],
      ["calor", tx("Calor húmedo", "Humid heat"), tx("Tomá agua seguido y evitá el sol fuerte.", "Drink water often and avoid strong sun.")],
    ].map(([mod, nombre, accion]) => ({ mod, nombre, accion, k: M[mod].clase(d), c: M[mod].clases[M[mod].clase(d)] }))
      .filter((x) => x.k >= 3).sort((a, b) => b.k - a.k);
    $("verano-destacados").innerHTML = items.length
      ? items.map((x) => `<li><i style="background:${x.c.color}"></i><span><strong>${x.nombre}:</strong> ${x.c.texto.toLowerCase()}<small>${x.accion}</small></span></li>`).join("")
      : `<li class="sin-destacados"><span>${tx("Ningún indicador está en niveles altos comparado con el resto de la provincia.", "No indicator is at high levels compared with the rest of the province.")}</span></li>`;
    if (items.length) $("verano-destacados").insertAdjacentHTML("beforeend", `<li class="destacados-pie"><a href="#prepararse">${tx("Ver todos los consejos ↓", "See all tips ↓")}</a></li>`);
  }

  function textoCaminos(cat) {
    return T(cat >= 4 ? "caminos.alta" : cat === 3 ? "caminos.media" : "caminos.baja");
  }

  function mostrarZona(id, { desplazar = false, localidad = null, conservarLugar = false } = {}) {
    if (!datos.emision.departamentos[id]) return;
    actual = id;
    const p = datos.porId[id];
    const d = datos.emision.departamentos[id];
    const e = datos.emision;
    if (!conservarLugar) {
      interaccion++;
      const lugar = localidad || datos.localidades.find((l) => l.depto === id && l.nombre === p.cabecera) || datos.localidades.find((l) => l.depto === id);
      lugarPronostico = { centro: lugar.centro, cabecera: lugar.nombre, nombre: p.nombre, localidadId: lugar.id };
    }
    window.Pronostico.mostrar(id, lugarPronostico);
    if (mapa.mapa.getSource("punto-pronostico")) mapa.mapa.getSource("punto-pronostico").setData({type:"Feature",properties:{},geometry:{type:"Point",coordinates:lugarPronostico.centro}});

    $("titulo-zona").textContent = T("zona.titulo", p.cabecera, p.nombre);
    rotularLugar(p.nombre);
    $("linea-nino").innerHTML = T("zona.nino", S.pct(e.prob_nino), `<span class="etiqueta-demo">${T("demo.dato")}</span>`);

    // Lluvia
    const l = d.lluvia;
    $("lluvia-nivel").innerHTML = nivelHTML("lluvia", d, tx("Lluvia del verano", "Summer rainfall"));
    const anomPron = typeof l.anom_pronostico_pct === "number" ? l.anom_pronostico_pct : null;
    $("lluvia-cifra").hidden = anomPron === null;
    if (anomPron !== null) $("lluvia-cifra").innerHTML = `<strong>${anomPron >= 0 ? "+" : "−"}${Math.abs(anomPron)} %</strong><span>${tx(`de lluvia respecto de lo normal (${l.normal_mm} mm)`, `rain compared with normal (${l.normal_mm} mm)`)}</span>`;
    const dosCat = l.prob_normal === null || l.prob_normal === undefined;
    const cats = dosCat
      ? [[T("lluvia.mas"), l.prob_superior], [T("lluvia.menos"), l.prob_inferior]]
      : [[T("lluvia.mas"), l.prob_superior], [T("lluvia.normal"), l.prob_normal], [T("lluvia.menos"), l.prob_inferior]];
    const mayor = Math.max(...cats.map((c) => c[1]));
    // Las 51 simulaciones del modelo europeo, una por punto
    const puntos = $("lluvia-miembros");
    const leyendaPrevia = puntos.nextElementSibling;
    if (leyendaPrevia && leyendaPrevia.classList.contains("leyenda-miembros")) leyendaPrevia.remove();
    if (dosCat) {
      const total = 51, si = Math.round(l.prob_superior * total);
      puntos.innerHTML = Array.from({ length: total }, (_, i) => `<i class="${i < si ? "si" : ""}"></i>`).join("");
      puntos.setAttribute("role", "img");
      puntos.setAttribute("aria-label", T("lluvia.puntos-aria", si, total));
      puntos.hidden = false;
      puntos.insertAdjacentHTML("afterend", `<p class="leyenda-miembros">${T("lluvia.puntos", si, total)}</p>`);
    } else {
      puntos.hidden = true;
    }
    const caja = $("lluvia-terciles");
    caja.style.gridTemplateColumns = `repeat(${cats.length}, minmax(0, 1fr))`;
    caja.innerHTML = cats.map(([t, v]) => `<div class="${v === mayor ? "destacado" : ""}">${t}<span>${S.pct(v)}</span></div>`).join("");
    caja.hidden = dosCat; // con dos categorías, los 51 puntos ya muestran la proporción
    const masMenos = (v) => T("lluvia.masmenos", v);
    $("lluvia-texto").innerHTML = tx(`En los veranos con El Niño de años anteriores llovió en promedio <strong>${masMenos(l.anom_nino_pct)}</strong> que lo normal.`, `In past El Niño summers it rained <strong>${masMenos(l.anom_nino_pct)}</strong> than normal on average.`);

    // Caminos, dengue y calor
    $("caminos-nivel").innerHTML = nivelHTML("anegamiento", d, T("rot.caminos"));
    $("caminos-texto").textContent = textoCaminos(d.anegamiento.categoria);
    $("dengue-nivel").innerHTML = nivelHTML("dengue", d, T("rot.dengue"));
    $("calor-nivel").innerHTML = nivelHTML("calor", d, T("rot.calor"));
    $("dengue-texto").textContent = TEXTOS_NIVEL.dengue[banda(S.MODULOS.dengue.clase(d))]();
    $("calor-texto").textContent = TEXTOS_NIVEL.calor[banda(S.MODULOS.calor.clase(d))]();
    destacados(d, p.nombre);

    // Agua observada
    const a = d.agua_obs;
    const hayPrevio = a.km2_mes_anterior !== null && a.km2_mes_anterior !== undefined;
    const dif = hayPrevio ? a.km2 - a.km2_mes_anterior : 0;
    const parecido = hayPrevio && Math.abs(dif) < Math.max(0.5, 0.1 * a.km2_mes_anterior);
    const comp = !hayPrevio ? "" : T(parecido ? "agua.parecido" : dif > 0 ? "agua.mas" : "agua.menos");
    $("agua-texto").innerHTML = T("agua.texto", S.fechaLarga(e.agua_obs.fecha_imagen), p.nombre, S.num(a.km2), comp);
    $("agua-km2").textContent = `${S.num(a.km2)} km²`;
    $("agua-caminos").textContent = a.km_caminos === null || a.km_caminos === undefined ? T("agua.sin-dato") : `${S.num(a.km_caminos)} km`;
    $("agua-cambio").textContent = !hayPrevio ? T("agua.sin-previo") : parecido ? T("agua.similar") : T("agua.cambio", dif > 0, S.num(Math.abs(dif)));

    mapa.seleccionar(id);
    S.guardarPreferido(id);
    const url = new URL(location.href);
    url.searchParams.set("d", id);
    if (lugarPronostico.localidadId) url.searchParams.set("localidad", lugarPronostico.localidadId);
    else url.searchParams.delete("localidad");
    history.replaceState(null, "", url);
    if (desplazar) {
      // desde el buscador o la ubicación: en "próximos días" se va directo al pronóstico;
      // en "verano", al mapa con su ficha emergente
      abrirEmergente(id);
      if (horizonte === "dias") $("resumen").scrollIntoView({ behavior: "smooth", block: "start" });
      else $("mapa-contenedor").scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  // Indica sobre el mapa qué lugar se está mostrando
  function rotularLugar(depto) {
    const es = I.idioma === "es", lp = lugarPronostico;
    if (!lp) return;
    const lugar = horizonte === "dias" ? (lp.dispositivo ? (es ? "Tu ubicación" : "Your location") : lp.cabecera) + (depto ? ` · ${depto}` : "") : depto;
    $("visor-lugar").innerHTML = `<span>${es ? "Mostrando" : "Showing"}:</span> <strong></strong>`;
    $("visor-lugar").querySelector("strong").textContent = lugar;
  }

  // Ficha emergente del departamento, sobre el mapa
  let emergente = null;
  function htmlEmergente(id) {
    const p = datos.porId[id], d = datos.emision.departamentos[id];
    if (tabActiva === "precipitacion") return `<div class="pop"><div class="pop-cab"><strong>${lugarPronostico.dispositivo ? (I.idioma === "es" ? "Tu ubicación" : "Your location") : lugarPronostico.cabecera}</strong><span>${p.nombre}</span></div><p>${window.PrecipitacionMapa.descripcion(lugarPronostico.centro)}</p><div class="pop-pie"><button type="button" data-ficha>${I.idioma === "es" ? "Ver los 7 días ↓" : "See all 7 days ↓"}</button></div></div>`;
    const M = S.MODULOS;
    const fila = (modulo, rotulo, valor, extra) => {
      const m = M[modulo], c = m.clases[m.clase(d)];
      return `<li class="${modulo === tabActiva ? "activo" : ""}"><i style="background:${c.color}"></i>` +
        `<span><small>${rotulo}</small><b>${valor || c.texto}</b>${extra ? `<em>${extra}</em>` : ""}</span></li>`;
    };
    const l = d.lluvia;
    const anom = typeof l.anom_pronostico_pct === "number" ? T("pop.lluvia-anom", T("lluvia.masmenos", l.anom_pronostico_pct)) : "";
    const a = d.agua_obs;
    return `<div class="pop"><div class="pop-cab"><strong>${p.nombre}</strong><span>${T("pop.alrededores", p.cabecera)}</span></div>` +
      `<ul class="pop-lista">` +
      fila("lluvia", T("pop.lluvia"), null, anom) +
      fila("anegamiento", T("pop.caminos")) +
      fila("dengue", T("pop.dengue")) +
      fila("calor", T("pop.calor")) +
      fila("agua", T("pop.agua"), `${S.num(a.km2)} km²`) +
      `</ul><div class="pop-pie"><button type="button" data-ficha>${T("pop.ficha")}</button></div></div>`;
  }
  function abrirEmergente(id, lngLat) {
    const m = mapa.mapa;
    const lugar = lngLat || datos.porId[id].centro;
    if (emergente) emergente.remove();
    emergente = new maplibregl.Popup({ className: "pop-depto", maxWidth: "320px", offset: 10, focusAfterOpen: false })
      .setLngLat(lugar).setHTML(htmlEmergente(id)).addTo(m);
    mapa.tooltip(false);
    emergente.on("close", () => { mapa.tooltip(true); emergente = null; });
    emergente.getElement().querySelector("[data-ficha]").addEventListener("click", () => $("resumen").scrollIntoView({ behavior: "smooth", block: "start" }));
    emergente.idDepto = id;
    requestAnimationFrame(() => ajustarEmergente());
  }
  // si la ficha emergente no entra en el mapa, se corre el mapa lo justo para que se vea entera
  function ajustarEmergente() {
    if (!emergente) return;
    const r = emergente.getElement().getBoundingClientRect(), c = $("mapa-contenedor").getBoundingClientRect();
    let dx = 0, dy = 0;
    if (r.bottom > c.bottom - 10) dy = r.bottom - c.bottom + 14;
    if (r.top - dy < c.top + 10) dy = r.top - c.top - 14;
    if (r.right > c.right - 10) dx = r.right - c.right + 14;
    if (r.left - dx < c.left + 10) dx = r.left - c.left - 14;
    if (dx || dy) mapa.mapa.panBy([dx, dy], { duration: 350 });
  }
  // tocar un departamento: actualiza la ficha y abre la ficha emergente
  function reengancharEmergente() {
    emergente.getElement().querySelector("[data-ficha]").addEventListener("click", () => $("resumen").scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  function alTocar(id, lngLat) {
    if (tabActiva === "precipitacion") return;
    mostrarZona(id);
    abrirEmergente(id, lngLat);
  }

  function pintarMapa() {
    window.PrecipitacionMapa.activar(tabActiva === "precipitacion");
    if (tabActiva === "precipitacion") {
      document.querySelectorAll("#tabs .tab").forEach(b => {
        const sel = b.dataset.tab === tabActiva; b.setAttribute("aria-selected",sel); b.tabIndex = sel ? 0 : -1;
      });
      return;
    }
    const m = S.MODULOS[tabActiva];
    const colores = {};
    Object.entries(datos.emision.departamentos).forEach(([id, d]) => { colores[id] = m.clases[m.clase(d)].color; });
    mapa.colorear(colores);
    $("leyenda").innerHTML = `<h3>${m.leyendaTitulo}</h3>` +
      m.clases.slice().reverse().map((c) => `<div class="leyenda-item"><span class="leyenda-color" style="background:${c.color}"></span>${c.texto}</div>`).join("") +
      `<p>${T("mapa.ayuda")} <span class="etiqueta-demo">${T("demo.datos")}</span></p>`;
    document.querySelectorAll("#tabs .tab").forEach((b) => {
      const sel = b.dataset.tab === tabActiva;
      b.setAttribute("aria-selected", sel);
      b.tabIndex = sel ? 0 : -1;
    });
  }

  function rotularTabs() {
    document.querySelectorAll("#tabs .tab").forEach((b) => { b.textContent = S.MODULOS[b.dataset.tab].nombre; });
  }

  function armarTabs() {
    $("tabs").innerHTML = ORDEN_TABS.filter((k) => k !== "precipitacion").map((k) => `<button class="tab" role="tab" type="button" data-tab="${k}" aria-controls="mapa-contenedor">${S.MODULOS[k].nombre}</button>`).join("");
    $("tabs").addEventListener("click", (e) => {
      const b = e.target.closest(".tab");
      if (b) { tabActiva = b.dataset.tab; pintarMapa(); if (emergente) emergente.setHTML(htmlEmergente(emergente.idDepto)), reengancharEmergente(); }
    });
    $("tabs").addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const orden = ORDEN_TABS.filter(k => horizonte === "dias" ? k === "precipitacion" : k !== "precipitacion");
      const i = orden.indexOf(tabActiva) + (e.key === "ArrowRight" ? 1 : -1);
      tabActiva = orden[(i + orden.length) % orden.length];
      pintarMapa();
      document.querySelector(`#tabs [data-tab="${tabActiva}"]`).focus();
    });
    document.querySelectorAll("a[data-tab]").forEach((a) => a.addEventListener("click", () => { cambiarHorizonte("verano", a.dataset.tab); }));
  }

  function armarBuscador() {
    const input = $("buscar"), lista = $("sugerencias");
    let resultados = [], marcado = -1;

    const cerrar = () => { lista.hidden = true; input.setAttribute("aria-expanded", "false"); marcado = -1; };
    const elegir = (r) => { input.value = r.valor; cerrar(); $("mensaje").textContent = ""; mostrarZona(r.depto, { desplazar: true, localidad: r.localidad }); };
    const dibujar = () => {
      lista.innerHTML = resultados.map((r, i) => `<li role="option" id="op-${i}" aria-selected="${i === marcado}"><span>${r.texto}</span><small>${r.sub}</small></li>`).join("");
      lista.hidden = !resultados.length;
      input.setAttribute("aria-expanded", String(!!resultados.length));
      if (marcado >= 0) input.setAttribute("aria-activedescendant", "op-" + marcado); else input.removeAttribute("aria-activedescendant");
    };

    input.addEventListener("input", () => { resultados = S.buscar(indice, input.value); marcado = -1; dibujar(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" && resultados.length) { marcado = (marcado + 1) % resultados.length; dibujar(); e.preventDefault(); }
      else if (e.key === "ArrowUp" && resultados.length) { marcado = (marcado - 1 + resultados.length) % resultados.length; dibujar(); e.preventDefault(); }
      else if (e.key === "Escape") cerrar();
    });
    lista.addEventListener("mousedown", (e) => {
      const li = e.target.closest("li");
      if (li) { e.preventDefault(); elegir(resultados[Number(li.id.slice(3))]); }
    });
    input.addEventListener("blur", () => setTimeout(cerrar, 100));
    $("buscador").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = marcado >= 0 ? resultados[marcado] : S.buscar(indice, input.value, 1)[0];
      if (r) elegir(r);
      else $("mensaje").textContent = T(input.value.trim() ? "buscar.no-encontrado" : "buscar.vacio");
    });

    $("ubicacion").addEventListener("click", () => usarUbicacion(true));
  }

  function usarUbicacion(desplazar = false) {
    if (!navigator.geolocation) { $("mensaje").textContent = T("ubic.no-soportada"); return; }
    const turno = ++interaccion;
    $("mensaje").textContent = T("ubic.buscando");
    navigator.geolocation.getCurrentPosition((pos) => {
      if (turno !== interaccion) return;
      const centro = [pos.coords.longitude, pos.coords.latitude];
      const id = S.deptoEnPunto(datos, ...centro);
      lugarPronostico = { centro, cabecera: "", nombre: id ? datos.porId[id].nombre : "", dispositivo: true };
      if (id) {
        mostrarZona(id, { desplazar, conservarLugar: true });
        $("mensaje").textContent = T("ubic.encontrada", datos.porId[id].nombre);
      } else {
        window.Pronostico.mostrar("dispositivo", lugarPronostico);
        const url = new URL(location.href);
        url.searchParams.delete("localidad");
        history.replaceState(null, "", url);
        $("mensaje").textContent = I.idioma === "es" ? "Pronóstico para tu ubicación. El mapa estacional cubre Chaco." : "Forecast for your location. The seasonal map covers Chaco.";
        rotularLugar("");
      }
    }, () => {
      if (turno === interaccion) $("mensaje").textContent = T("ubic.error");
    }, { timeout: 10000, maximumAge: 600000, enableHighAccuracy: true });
  }

  async function ubicacionAutorizada() {
    const turno = interaccion;
    try {
      const permiso = await navigator.permissions.query({ name: "geolocation" });
      if (permiso.state === "granted" && turno === interaccion) usarUbicacion();
    } catch (_) { /* Navegadores sin Permissions API: usar el botón. */ }
  }

  function armarCompartir() {
    document.querySelectorAll("[data-compartir]").forEach((boton) => boton.addEventListener("click", async () => {
      const p = datos.porId[actual], d = datos.emision.departamentos[actual];
      const url = location.href;
      const lugar = lugarPronostico && !lugarPronostico.dispositivo ? lugarPronostico.cabecera : p.nombre;
      const texto = horizonte === "dias" ? (I.idioma === "es" ? `Pronóstico de lluvia y tormentas para los próximos 7 días en ${lugar}.` : `Rain and thunderstorm forecast for the next 7 days in ${lugar}.`) : T("compartir.texto", p.cabecera, p.nombre, I.trimestreTexto(datos.emision),
        S.MODULOS.lluvia.clases[S.MODULOS.lluvia.clase(d)].texto.toLowerCase(),
        S.MODULOS.anegamiento.clases[d.anegamiento.categoria - 1].texto.toLowerCase()) + " " +
        T(datos.emision.demo ? "compartir.demo" : "compartir.real");
      if (navigator.share) {
        try { await navigator.share({ title: "El Niño Argentina", text: texto, url }); } catch (e) { /* cancelado */ }
      } else {
        window.open("https://wa.me/?text=" + encodeURIComponent(texto + " " + url), "_blank", "noopener");
      }
    }));
  }

  function cambiarHorizonte(nuevo, tab) {
    horizonte = nuevo;
    tabActiva = tab || (nuevo === "dias" ? "precipitacion" : "lluvia");
    if (emergente) emergente.remove();
    const url = new URL(location.href); url.searchParams.set("vista", horizonte); history.replaceState(null,"",url);
    textosGenerales(); if (mapa.mapa.isStyleLoaded()) pintarMapa();
    requestAnimationFrame(() => mapa.mapa.resize());
  }

  // Textos que dependen de la emisión y del idioma
  function textosGenerales() {
    const e = datos.emision;
    const es = I.idioma === "es", dias = horizonte === "dias";
    document.body.dataset.horizonte = horizonte;
    document.querySelectorAll("[data-horizonte-btn]").forEach(b => b.setAttribute("aria-pressed", b.dataset.horizonteBtn === horizonte));
    $("titulo-explorador").textContent = dias ? (es ? "¿Va a llover en tu localidad?" : "Will it rain in your town?") : (es ? "¿Qué se espera para este verano?" : "What is expected this summer?");
    $("intro-horizonte").textContent = dias ? (es ? "Pronóstico día por día para tu localidad. Buscala, usá tu ubicación o tocá el mapa." : "Day-by-day forecast for your town. Search for it, use your location or tap the map.") : (es ? "Tendencias para todo el verano (diciembre a febrero) por departamento: lluvia, caminos, dengue y calor. No dice qué día va a llover." : "Trends for the whole summer (December–February) by department: rain, roads, dengue and heat. It does not say which day it will rain.");
    $("visor-sobre").textContent = dias ? (es ? "Próximos 7 días · por localidad" : "Next 7 days · by town") : (es ? "Diciembre a febrero · por departamento" : "December–February · by department");
    $("titulo-visor").textContent = dias ? (es ? "Mapa de precipitación" : "Precipitation map") : (es ? "Tendencias del verano" : "Summer outlook");
    $("nav-zona").textContent = dias ? (es ? "Mi pronóstico" : "My forecast") : (es ? "Mi zona" : "My area");
    $("enlace-ficha").textContent = dias ? (es ? "Ver pronóstico de 7 días ↓" : "See 7-day forecast ↓") : (es ? "Ver ficha del verano ↓" : "See summer summary ↓");
    if (actual) rotularLugar(datos.porId[actual].nombre);
    document.querySelectorAll(".js-trimestre").forEach((n) => { n.textContent = I.trimestreTexto(e); });
    $("franja-emision").textContent = dias ? (es ? "Pronóstico local · próximos 7 días · hora argentina" : "Local forecast · next 7 days · Argentina time") : T("franja", S.mesLargo(e.emision + "-01"), S.mesLargo(e.proxima_emision + "-01"));
  }

  async function iniciar() {
    $("titulo-zona").textContent = T("cargando");
    try {
      datos = await S.cargarDatos();
    } catch (err) { S.mostrarError(err); return; }
    const e = datos.emision;
    textosGenerales();
    indice = S.indiceBusqueda(datos);
    mapa = S.crearMapa("mapa-contenedor", datos, alTocar);
    armarTabs();
    document.querySelectorAll("[data-horizonte-btn]").forEach(b => b.addEventListener("click", () => cambiarHorizonte(b.dataset.horizonteBtn)));
    armarBuscador();
    armarCompartir();
    $("pronostico-reintentar").addEventListener("click", () => {
      if (actual) window.Pronostico.mostrar(actual, lugarPronostico, { forzar: true });
    });
    await mapa.listo;
    window.PrecipitacionMapa.iniciar(mapa.mapa);
    mapa.mapa.on("click", "precipitacion-celdas", (ev) => {
      const id = S.deptoEnPunto(datos, ev.lngLat.lng, ev.lngLat.lat);
      if (id) {
        mostrarZona(id, { localidad: {centro:[ev.lngLat.lng,ev.lngLat.lat], nombre: I.idioma === "es" ? "Punto elegido en el mapa" : "Selected map point"} });
        abrirEmergente(id,ev.lngLat);
      }
    });
    const etiquetas = [];
    for (const l of [...datos.localidades].sort((a,b) => Number(b.nombre === datos.porId[b.depto].cabecera) - Number(a.nombre === datos.porId[a.depto].cabecera))) {
      const el = document.createElement("button"); el.type="button"; el.className="localidad-mapa";el.textContent=l.nombre;el.title=l.nombre;
      el.addEventListener("click", (ev) => {ev.stopPropagation();mostrarZona(l.depto,{localidad:l}); $("resumen").scrollIntoView({behavior:"smooth"});});
      new maplibregl.Marker({element:el,anchor:"left"}).setLngLat(l.centro).addTo(mapa.mapa);
      etiquetas.push({el,l});
    }
    const ordenarEtiquetas = () => {
      const cajas = [];
      for (const {el,l} of etiquetas) {
        const p = mapa.mapa.project(l.centro), w = l.nombre.length*5.4+12;
        const r = {x:p.x,y:p.y,w,h:16};
        const ocupado = cajas.some(c => r.x < c.x+c.w+4 && r.x+r.w+4 > c.x && r.y < c.y+c.h+3 && r.y+r.h+3 > c.y);
        el.style.visibility = ocupado ? "hidden" : "visible";
        if (!ocupado) cajas.push(r);
      }
    };
    mapa.mapa.on("moveend", ordenarEtiquetas);
    mapa.mapa.on("idle", ordenarEtiquetas);
    pintarMapa();
    const pedido = new URLSearchParams(location.search).get("d");
    const inicial = [pedido, S.leerPreferido(), POR_DEFECTO].find((x) => x && e.departamentos[x]);
    const localidad = datos.localidades.find((l) => l.id === new URLSearchParams(location.search).get("localidad"));
    mostrarZona(localidad ? localidad.depto : inicial, { localidad });
    ubicacionAutorizada();

    document.addEventListener("idioma", () => {
      textosGenerales();
      indice = S.indiceBusqueda(datos);
      $("mensaje").textContent = "";
      rotularTabs();
      pintarMapa();
      if (actual) mostrarZona(actual, { conservarLugar: true });
      if (emergente) { emergente.setHTML(htmlEmergente(emergente.idDepto)); reengancharEmergente(); }
    });
  }

  S.registrarSW();
  iniciar();
})();

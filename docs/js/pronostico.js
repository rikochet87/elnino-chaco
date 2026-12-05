/* Pronóstico diario por punto representativo. Open-Meteo, CC BY 4.0. */
(function () {
  "use strict";
  const DIAS = 7, TTL = 60 * 60 * 1000;
  const memoria = new Map(), pendientes = new Map();
  let seleccion = 0;
  const es = () => window.I18N.idioma === "es";
  const texto = (a, b) => es() ? a : b;
  const clave = (id) => `pronostico-7-v3-${id}`;

  function validar(datos) {
    const d = datos && datos.daily;
    if (!d || !Array.isArray(d.time) || d.time.length !== DIAS ||
        !["precipitation_sum", "precipitation_probability_max", "weather_code"].every(
          (k) => Array.isArray(d[k]) && d[k].length === DIAS)) throw new Error("Pronóstico incompleto");
    d.time.forEach((fecha, i) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || (i && fecha <= d.time[i - 1])) throw new Error("Fecha inválida");
      for (const [k, max] of [["precipitation_sum", Infinity], ["precipitation_probability_max", 100], ["weather_code", 99]]) {
        const v = d[k][i];
        if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) throw new Error("Valor inválido");
      }
    });
    return datos;
  }

  function leer(id) {
    if (memoria.has(id)) return memoria.get(id);
    try {
      const copia = JSON.parse(localStorage.getItem(clave(id)));
      if (copia && Number.isFinite(copia.consultado)) {
        validar(copia.datos);
        memoria.set(id, copia);
        return copia;
      }
    } catch (_) { /* caché ausente o inválida */ }
    return null;
  }

  async function descargar(id, centro, privada = false) {
    if (pendientes.has(id)) return pendientes.get(id);
    const tarea = (async () => {
      const params = new URLSearchParams({ latitude: centro[1], longitude: centro[0],
        daily: "precipitation_sum,precipitation_probability_max,weather_code",
        hourly: "precipitation,precipitation_probability,weather_code",
        timezone: "America/Argentina/Buenos_Aires", forecast_days: DIAS });
      const respuesta = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
        signal: AbortSignal.timeout(15000), cache: "no-store"
      });
      if (!respuesta.ok) throw new Error(`Open-Meteo: ${respuesta.status}`);
      const datos = validar(await respuesta.json());
      let ensamble = null;
      try {
        const ep = new URLSearchParams({latitude: centro[1], longitude: centro[0], daily: "precipitation_sum", models: "icon_seamless", forecast_days: DIAS, timezone: "America/Argentina/Buenos_Aires"});
        const er = await fetch(`https://ensemble-api.open-meteo.com/v1/ensemble?${ep}`, {signal: AbortSignal.timeout(20000), cache: "no-store"});
        if (!er.ok) throw Error("Ensamble no disponible");
        ensamble = window.Ensamble.diario(await er.json());
        if (ensamble.some((d,i) => d.fecha !== datos.daily.time[i])) throw Error("Fechas distintas");
      } catch (_) { ensamble = null; }
      const copia = { consultado: Date.now(), datos, ensamble };
      memoria.set(id, copia);
      try { if (!privada) localStorage.setItem(clave(id), JSON.stringify(copia)); } catch (_) { /* almacenamiento no disponible */ }
      return copia;
    })();
    pendientes.set(id, tarea);
    try { return await tarea; } finally { pendientes.delete(id); }
  }

  function condicion(codigo) {
    if (codigo === null) return texto("Sin dato", "No data");
    if ([95, 96, 99].includes(codigo)) return texto(codigo === 95 ? "Tormentas" : "Tormentas con granizo", codigo === 95 ? "Thunderstorms" : "Thunderstorms with hail");
    if ([80, 81, 82].includes(codigo)) return texto("Chaparrones", "Rain showers");
    if ([56, 57, 66, 67].includes(codigo)) return texto("Precipitación helada", "Freezing precipitation");
    if ([61, 63, 65].includes(codigo)) return texto("Lluvia", "Rain");
    if ([51, 53, 55].includes(codigo)) return texto("Llovizna", "Drizzle");
    if ([71, 73, 75, 77, 85, 86].includes(codigo)) return texto("Nieve", "Snow");
    if ([45, 48].includes(codigo)) return texto("Niebla", "Fog");
    if ([0, 1].includes(codigo)) return texto("Despejado", "Clear");
    if ([2, 3].includes(codigo)) return texto("Nublado", "Cloudy");
    return texto("Sin clasificación", "Unclassified");
  }

  const ICONOS = {
    sol: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="#F2B233"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="#F2B233" stroke-width="1.8" stroke-linecap="round"/></svg>',
    nube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5z" fill="#C9D4DE"/></svg>',
    lluvia: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 6.5a3.8 3.8 0 0 1-.5 7.5z" fill="#9FB3C6"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3" stroke="#2C7FB8" stroke-width="2" stroke-linecap="round"/></svg>',
    tormenta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 6.5a3.8 3.8 0 0 1-.5 7.5z" fill="#7D8FA3"/><path d="M12.5 12l-3 5h3l-1.5 5 4.5-7h-3l1.5-3z" fill="#E8A21A"/></svg>',
    niebla: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16M3 13h18M5 17h14" stroke="#9FB3C6" stroke-width="2" stroke-linecap="round"/></svg>'
  };
  function icono(codigo) {
    if ([95, 96, 99].includes(codigo)) return ICONOS.tormenta;
    if (codigo >= 51 && codigo <= 86) return ICONOS.lluvia;
    if ([45, 48].includes(codigo)) return ICONOS.niebla;
    if ([0, 1].includes(codigo)) return ICONOS.sol;
    return ICONOS.nube;
  }
  const hoyAR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  let fechaMarcada = null;
  function marcarDia(fecha) {
    fechaMarcada = fecha;
    const lista = document.getElementById("pronostico-tarjetas");
    Array.from(lista.children || []).forEach((li) => {
      const b = li.children && li.children[0];
      if (b && b.setAttribute) b.setAttribute("aria-pressed", String(b.dataset.fecha === fecha));
    });
  }

  function tarjetas(d, locale) {
    const lista = document.getElementById("pronostico-tarjetas");
    lista.replaceChildren();
    const hoy = hoyAR(), manana = new Date(Date.parse(hoy + "T12:00:00-03:00") + 864e5).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    for (let i = 0; i < d.time.length; i++) {
      const fecha = d.time[i], codigo = d.weather_code[i], mm = d.precipitation_sum[i], prob = d.precipitation_probability_max[i];
      const f = new Date(fecha + "T12:00:00-03:00");
      const nombre = fecha === hoy ? texto("Hoy", "Today") : fecha === manana ? texto("Mañana", "Tomorrow")
        : f.toLocaleDateString(locale, { weekday: "short", timeZone: "America/Argentina/Buenos_Aires" });
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dia-tarjeta" + ([95, 96, 99].includes(codigo) ? " es-tormenta" : "") + (mm !== null && mm >= 20 ? " es-fuerte" : "");
      b.dataset.fecha = fecha;
      const mmTxt = mm === null ? "—" : `${mm.toLocaleString(locale, { maximumFractionDigits: mm < 10 ? 1 : 0 })} mm`;
      const probTxt = prob === null ? "—" : `${prob} %`;
      b.innerHTML = `<span class="dt-dia">${nombre}</span><span class="dt-fecha">${f.toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" })}</span>` +
        `<span class="dt-icono">${icono(codigo)}</span><span class="dt-cond">${condicion(codigo)}</span>` +
        `<span class="dt-mm">${mmTxt}</span>` +
        `<span class="dt-prob"><span class="dt-barra"><i style="width:${prob ?? 0}%"></i></span><span>${probTxt}</span></span>`;
      b.title = `${condicion(codigo)} · ${mmTxt} · ${texto("probabilidad", "probability")} ${probTxt}`;
      if (b.addEventListener) b.addEventListener("click", () => {
        marcarDia(fecha);
        if (window.PrecipitacionMapa && window.PrecipitacionMapa.elegirFecha) window.PrecipitacionMapa.elegirFecha(fecha);
      });
      li.append(b);
      lista.append(li);
    }
    if (fechaMarcada) marcarDia(fechaMarcada);
    // resumen en una frase
    let max = -1, iMax = -1, tormentas = 0;
    d.time.forEach((_, i) => {
      const v = d.precipitation_sum[i] ?? -1;
      if (v > max) { max = v; iMax = i; }
      if ([95, 96, 99].includes(d.weather_code[i])) tormentas++;
    });
    const diaMax = iMax >= 0 ? new Date(d.time[iMax] + "T12:00:00-03:00").toLocaleDateString(locale, es() ? { weekday: "long", day: "numeric", timeZone: "America/Argentina/Buenos_Aires" } : { weekday: "long", month: "short", day: "numeric", timeZone: "America/Argentina/Buenos_Aires" }) : "";
    const resumen = max < 1
      ? texto("No se espera lluvia importante en los próximos 7 días.", "No significant rain expected in the next 7 days.")
      : texto(`El día más lluvioso sería el ${diaMax}, con unos ${Math.round(max)} mm.`, `The wettest day would be ${diaMax}, with about ${Math.round(max)} mm.`) +
        (tormentas ? texto(` Hay tormentas previstas en ${tormentas} de 7 días.`, ` Thunderstorms are expected on ${tormentas} of 7 days.`) : "");
    document.getElementById("pronostico-resumen").textContent = resumen;
  }

  function dibujar(copia, guardado) {
    const d = copia.datos.daily, locale = window.I18N.locale();
    tarjetas(d, locale);
    const tabla = document.getElementById("pronostico-dias");
    tabla.replaceChildren();
    for (let i = 0; i < d.time.length; i++) {
      const fila = document.createElement("tr");
      if ([95, 96, 99].includes(d.weather_code[i])) fila.className = "dia-tormenta";
      const valores = [new Date(d.time[i] + "T12:00:00-03:00").toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" }),
        condicion(d.weather_code[i]),
        d.precipitation_sum[i] === null ? "—" : `${d.precipitation_sum[i].toLocaleString(locale, { maximumFractionDigits: 1 })} mm`,
        d.precipitation_probability_max[i] === null ? "—" : `${d.precipitation_probability_max[i]} %`];
      const etiquetas = ["", texto("Tiempo previsto","Weather"), texto("Cantidad prevista","Expected amount"), texto("Probabilidad de precipitación","Precipitation probability"), texto("Mediana (P10–P90)","Median (P10–P90)"), "P(>1 mm)", "P(>10 mm)", "P(>20 mm)", "P(>50 mm)"];
      valores.forEach((valor, j) => {
        const celda = document.createElement(j ? "td" : "th");
        if (!j) celda.scope = "row";
        celda.textContent = valor;
        celda.dataset.label = etiquetas[j];
        fila.append(celda);
      });
      const e = copia.ensamble?.[i];
      for (const valor of [e ? `${e.mediana.toFixed(1)} (${e.p10.toFixed(1)}–${e.p90.toFixed(1)}) mm` : "—", ...[1,10,20,50].map(u => e ? `${e.prob[u]} %` : "—")]) {
        const celda = document.createElement("td"); celda.textContent = valor; celda.dataset.label = etiquetas[fila.children.length]; fila.append(celda);
      }
      tabla.append(fila);
    }
    document.getElementById("pronostico-tabla").hidden = false;
    document.getElementById("ensamble-estado").textContent = copia.ensamble ? texto(
      `ICON-EPS · ${copia.ensamble[0].miembros} simulaciones. Mediana y rango P10–P90; proporción que supera cada umbral, sin calibración local. Días de 00 a 24 h (Argentina).`,
      `ICON-EPS · ${copia.ensamble[0].miembros} simulations. Median and P10–P90 range; fraction exceeding each threshold, without local calibration. Days run 00–24 h (Argentina).`) : texto("Ensamble no disponible; las probabilidades por umbral no se pudieron calcular.", "Ensemble unavailable; threshold probabilities could not be computed.");
    const horas = document.getElementById("pronostico-horas"); horas.replaceChildren();
    const h = copia.datos.hourly;
    if (h && Array.isArray(h.time)) {
      const inicio = new Date(); inicio.setMinutes(0,0,0);
      const indices = h.time.map((t,i) => i).filter(i => new Date(h.time[i]+"-03:00") >= inicio).slice(0,72);
      for (const i of indices) {
        const fila = document.createElement("tr");
        const fecha = new Date(h.time[i]+"-03:00").toLocaleString(locale, {day:"numeric",month:"short",hour:"2-digit",timeZone:"America/Argentina/Buenos_Aires"});
        for (const v of [fecha, condicion(h.weather_code?.[i] ?? null), Number.isFinite(h.precipitation?.[i]) ? `${h.precipitation[i]} mm` : "—", Number.isFinite(h.precipitation_probability?.[i]) ? `${h.precipitation_probability[i]} %` : "—"]) {
          const td = document.createElement("td"); td.textContent = v; fila.append(td);
        }
        horas.append(fila);
      }
      document.getElementById("horas-detalle").hidden = !indices.length;
    } else document.getElementById("horas-detalle").hidden = true;
    document.getElementById("pronostico-estado").textContent =
      (guardado ? texto("Copia guardada; no se pudo actualizar. Puede estar desactualizada. ", "Saved copy; update failed. It may be outdated. ") : "") +
      texto("Actualizado: ", "Updated: ") + new Date(copia.consultado).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) + texto(" (hora argentina) · Open-Meteo", " (Argentina time) · Open-Meteo");
  }

  async function mostrar(id, propiedades, { forzar = false } = {}) {
    const turno = ++seleccion;
    id = `${propiedades.centro[0].toFixed(4)},${propiedades.centro[1].toFixed(4)}`;
    if (propiedades.dispositivo) id = "dispositivo:" + id;
    document.getElementById("pronostico-titulo").textContent = texto("Lluvia y tormentas · próximos 7 días", "Rain and thunderstorms · next 7 days");
    document.getElementById("pronostico-zona").textContent = (propiedades.dispositivo ? texto("Tu ubicación actual", "Your current location") : propiedades.cabecera) + (propiedades.nombre ? " · " + propiedades.nombre : "");
    document.getElementById("pronostico-nota").textContent = texto(
      "Estimación para las coordenadas de la localidad o del dispositivo; puede variar en los alrededores. La probabilidad corresponde a precipitación, no a tormentas. Las tormentas se indican según el código meteorológico del modelo. No es una alerta oficial; consultá al SMN.",
      "Estimate for the town or device coordinates; conditions may vary nearby. Probability refers to precipitation, not thunderstorms. Thunderstorms follow the model’s weather code. This is not an official warning; consult SMN.");
    document.querySelectorAll("[data-pron-es]").forEach((n) => { n.textContent = es() ? n.dataset.pronEs : n.dataset.pronEn; });
    document.getElementById("pronostico-tabla").hidden = true;
    document.getElementById("pronostico-tarjetas").replaceChildren();
    document.getElementById("pronostico-resumen").textContent = "";
    document.getElementById("horas-detalle").hidden = true;
    document.getElementById("ensamble-estado").textContent = "";
    document.getElementById("pronostico-estado").textContent = texto("Consultando Open-Meteo…", "Loading Open-Meteo…");
    const copia = propiedades.dispositivo ? memoria.get(id) : leer(id);
    if (!forzar && copia && Date.now() - copia.consultado >= 0 && Date.now() - copia.consultado < TTL) { dibujar(copia, false); return; }
    try {
      const nueva = await descargar(id, propiedades.centro, propiedades.dispositivo);
      if (turno === seleccion) dibujar(nueva, false);
    } catch (_) {
      if (turno !== seleccion) return;
      if (copia) dibujar(copia, true);
      else document.getElementById("pronostico-estado").textContent = texto("No se pudo obtener el pronóstico. Revisá tu conexión y volvé a intentar.", "Could not load the forecast. Check your connection and retry.");
    }
  }
  const botonEscenarios = document.getElementById("alternar-escenarios");
  if (botonEscenarios && botonEscenarios.addEventListener) {
    const rotular = () => {
      const abierto = botonEscenarios.getAttribute("aria-expanded") === "true";
      botonEscenarios.textContent = abierto ? texto("Ocultar tabla detallada", "Hide detailed table") : texto("Ver tabla detallada y escenarios", "Show detailed table and scenarios");
    };
    botonEscenarios.addEventListener("click", () => {
      const abierto = botonEscenarios.getAttribute("aria-expanded") !== "true";
      botonEscenarios.setAttribute("aria-expanded", String(abierto));
      botonEscenarios.closest(".pronostico").classList.toggle("detalle-activo", abierto);
      rotular();
    });
    document.addEventListener("idioma", rotular);
    rotular();
  }
  window.Pronostico = { mostrar, validar, condicion, marcarDia };
})();

"""Estudio histórico de los Niños para el Gran Resistencia (etapa 4 del simulador
de riesgo hídrico de Resistencia).

Para los Niños de 1982-83, 1997-98, 2015-16 y 2023-24, y el actual, mide desde
qué estado hídrico arrancó cada uno (punto de partida) y qué impacto tuvo, en dos
regiones:

  amgr    el Gran Resistencia (círculo de radio_km alrededor del centro): la lluvia local
  cuenca  todo lo que drena a Barranqueras (HydroBASINS nivel 4: Paraná y Paraguay)

Variables mensuales:
  lluvia      CHIRPS diario, suma del mes (mm)
  etp         Hargreaves con Tmín y Tmáx diarias medias del mes de ERA5-Land (mm)
  spi_k       SPI de 6, 12 y 24 meses (pipeline/spi.py)
  spei_k      SPEI de 6, 12 y 24 meses
  suelo_z     humedad del suelo 0-100 cm de ERA5-Land, anomalía estandarizada
  smap_z      humedad de la zona de raíces de SMAP L4 (desde 2015), anomalía estandarizada
              sobre 2015-2025 (registro corto: solo para comparar los Niños recientes)
  grace_cm    agua total almacenada (GRACE y GRACE-FO, mascones JPL), anomalía en cm
              respecto de 2004-2009 (solo cuenca; desde 2002)
  altura      Paraná en Barranqueras (INA, escala de Prefectura): media y máxima del mes
              y días sobre las cotas de alerta y evacuación

Mes 0 de cada Niño: el mes central del primer trimestre con ONI ≥ +0,5 °C del
episodio. Punto de partida: los valores del mes 0. Impacto: lo peor entre el mes 0
y el mes `impacto_meses`. Para el Niño actual, además, se compara cada Niño pasado
en el mismo mes relativo y se busca el más parecido por su punto de partida.

    python -m pipeline ninos            # todo (Earth Engine + INA + análisis)
    python -m pipeline ninos --sin-gee  # rehace el análisis con las series guardadas
"""

import calendar
import json
import math
from datetime import date

import requests

from . import oni, spi
from .comun import escribir_json, leer_json, ruta

VARIABLES_PARTIDA = ["spi_12", "spei_12", "suelo_z"]  # para buscar el Niño más parecido


# ------------------------------------------------------------------------- meses

def meses_entre(desde: str, hasta: str) -> list[str]:
    a, m = map(int, desde.split("-"))
    a1, m1 = map(int, hasta.split("-"))
    out = []
    while (a, m) <= (a1, m1):
        out.append(f"{a}-{m:02d}")
        a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return out


def mas_meses(mes: str, n: int) -> str:
    a, m = map(int, mes.split("-"))
    t = a * 12 + (m - 1) + n
    return f"{t // 12}-{t % 12 + 1:02d}"


def mes_central(temporada: str, anio: int) -> str:
    """Mes central de un trimestre del ONI: DJF 1998 → 1998-01, NDJ 1997 → 1997-12."""
    i = oni.TEMPORADAS.index(temporada)
    m = i + 1  # DJF (0) → enero
    return f"{anio}-{m:02d}"


# ------------------------------------------------------------------------- Niños

def verano(mes: str) -> int:
    """Año en que empieza el verano al que pertenece un mes: de julio a junio.

    Un Niño se nombra por el verano de su pico: el de 2015-16 empezó en 2014 según
    el ONI, pero su pico fue en noviembre-enero de 2015-16.
    """
    a, m = map(int, mes.split("-"))
    return a if m >= 7 else a - 1


def episodios_nino(serie: list[dict], umbral: float, minimo: int) -> list[dict]:
    """Episodios del ONI con su mes de inicio, pico e intensidad. El último puede estar en curso."""
    out = []
    for ep in oni.episodios(serie, umbral, minimo):
        i0, i1 = ep["indices"][0], ep["indices"][-1]
        ipico = max(ep["indices"], key=lambda j: serie[j]["anom"])
        s0, s1, sp = serie[i0], serie[i1], serie[ipico]
        anio = verano(mes_central(sp["temporada"], sp["anio"]))
        out.append({
            "nombre": f"{anio}-{str(anio + 1)[-2:]}",
            "anio": anio,
            "inicio": mes_central(s0["temporada"], s0["anio"]),
            "fin": mes_central(s1["temporada"], s1["anio"]),
            "pico_oni": sp["anom"], "pico_mes": mes_central(sp["temporada"], sp["anio"]),
            "intensidad": ep["intensidad"],
            "en_curso": i1 == len(serie) - 1,
        })
    # Un Niño en curso que todavía no llegó a 5 trimestres no es "episodio" para NOAA:
    # se agrega igual si el ONI viene sobre el umbral.
    cola = []
    for s in reversed(serie):
        if s["anom"] < umbral:
            break
        cola.append(s)
    if cola and not (out and out[-1]["en_curso"]):
        s0 = cola[-1]
        anio = verano(mes_central(cola[0]["temporada"], cola[0]["anio"]))
        out.append({"nombre": f"{anio}-{str(anio + 1)[-2:]}", "anio": anio,
                    "inicio": mes_central(s0["temporada"], s0["anio"]), "fin": None,
                    "pico_oni": max(c["anom"] for c in cola), "pico_mes": None,
                    "intensidad": oni.intensidad(max(c["anom"] for c in cola)), "en_curso": True})
    return out


# ------------------------------------------------------------------------- Earth Engine

def _region_amgr(ee, c):
    return ee.Geometry.Point([c["lon"], c["lat"]]).buffer(c["radio_km"] * 1000)


def _region_cuenca(ee, c):
    """Todas las subcuencas de HydroBASINS que drenan al punto (siguiendo NEXT_DOWN)."""
    fc = ee.FeatureCollection(f"WWF/HydroSHEDS/v1/Basins/hybas_{c['nivel_hybas']}")
    filas = fc.filterBounds(ee.Geometry.Rectangle(c["recuadro"])).reduceColumns(
        ee.Reducer.toList(2), ["HYBAS_ID", "NEXT_DOWN"]).get("list").getInfo()
    aguas_arriba = {}
    for h, d in filas:
        aguas_arriba.setdefault(int(d), []).append(int(h))
    salida = int(fc.filterBounds(ee.Geometry.Point(c["punto"])).first().get("HYBAS_ID").getInfo())
    pila, ids = [salida], set()
    while pila:
        h = pila.pop()
        ids.add(h)
        pila += aguas_arriba.get(h, [])
    return fc.filter(ee.Filter.inList("HYBAS_ID", sorted(ids))).geometry().dissolve(maxError=1000), len(ids)


def _mensual(ee, meses, region, escala, imagen_del_mes, bandas, tanda=60) -> dict:
    """{mes: {banda: valor}} reduciendo una imagen por mes sobre la región (media espacial).

    Pide de a `tanda` meses, para no pasar el límite de memoria de Earth Engine.
    """
    out = {}
    for i in range(0, len(meses), tanda):
        tramo = meses[i:i + tanda]

        def uno(mes):
            mes = ee.String(mes)
            ini = ee.Date.parse("YYYY-MM", mes)
            img = imagen_del_mes(ini, ini.advance(1, "month"))
            val = img.reduceRegion(ee.Reducer.mean(), region, escala, maxPixels=1e10, tileScale=4)
            return ee.Feature(None, val).set("mes", mes)

        fc = ee.FeatureCollection(ee.List(tramo).map(uno)).getInfo()
        for f in fc["features"]:
            p = f["properties"]
            out[p["mes"]] = {b: p.get(b) for b in bandas}
    return out


# Variable → (primer mes con dato, escala mínima, meses por consulta). SMAP es pesado:
# cada mes promedia unas 30 imágenes globales.
PEDIDOS = {
    "lluvia": ("1981-01", 0, 60), "temperatura": ("1981-01", 11132, 24), "suelo": ("1981-01", 11132, 60),
    "smap": ("2015-04", 9000, 6), "grace": ("2002-04", 27830, 60),
}
REFRESCAR_MESES = 4  # los últimos meses se piden de nuevo: CHIRPS y ERA5 los completan con atraso


def series_gee(cfg: dict, desde: str, hasta: str, cache_dir=None) -> dict:
    from .gee import iniciar

    ee = iniciar(cfg)
    c = cfg["ninos"]
    regiones = {"amgr": _region_amgr(ee, c["amgr"])}
    regiones["cuenca"], n_sub = _region_cuenca(ee, c["cuenca"])
    print(f"  Cuenca de Barranqueras: {n_sub} subcuencas de HydroBASINS, "
          f"{regiones['cuenca'].area(1000).divide(1e6).getInfo():,.0f} km²")
    meses = meses_entre(desde, hasta)
    f = c["fuentes"]
    chirps = ee.ImageCollection(f["chirps_diario"]).select("precipitation")
    era5d = ee.ImageCollection(f["era5_diario"])
    era5m = ee.ImageCollection(f["era5_mensual"])
    # Una pasada por día (13:30 UTC) en vez de las ocho: alcanza para la media del mes.
    smap = ee.ImageCollection(f["smap"]).select("sm_rootzone").filter(ee.Filter.calendarRange(13, 13, "hour"))
    grace = ee.ImageCollection(f["grace"]).select("lwe_thickness")

    def lluvia(i, f_):
        col = chirps.filterDate(i, f_)
        return col.sum().rename("lluvia").addBands(ee.Image.constant(col.size()).rename("dias_lluvia"))

    def temperatura(i, f_):
        col = era5d.filterDate(i, f_)
        return (col.select(["temperature_2m_min", "temperature_2m_max"]).mean().subtract(273.15)
                .rename(["tmin", "tmax"]).addBands(ee.Image.constant(col.size()).rename("dias_temp")))

    def suelo(i, f_):
        col = era5m.filterDate(i, f_).select(["volumetric_soil_water_layer_1", "volumetric_soil_water_layer_2", "volumetric_soil_water_layer_3"])
        # 0-100 cm: capas de 7, 21 y 72 cm
        img = col.mean().multiply(ee.Image.constant([7, 21, 72])).reduce(ee.Reducer.sum()).divide(100).rename("suelo")
        return ee.Image(ee.Algorithms.If(col.size().gt(0), img, ee.Image.constant(0).updateMask(0).rename("suelo")))

    def smap_mes(i, f_):
        col = smap.filterDate(i, f_)
        return ee.Image(ee.Algorithms.If(col.size().gt(0), col.mean().rename("smap"), ee.Image.constant(0).updateMask(0).rename("smap")))

    def grace_mes(i, f_):
        col = grace.filterDate(i, f_)
        return ee.Image(ee.Algorithms.If(col.size().gt(0), col.mean().rename("grace_cm"), ee.Image.constant(0).updateMask(0).rename("grace_cm")))

    funciones = {"lluvia": (lluvia, ["lluvia", "dias_lluvia"]), "temperatura": (temperatura, ["tmin", "tmax", "dias_temp"]),
                 "suelo": (suelo, ["suelo"]), "smap": (smap_mes, ["smap"]), "grace": (grace_mes, ["grace_cm"])}
    refrescar = set(meses[-REFRESCAR_MESES:])
    out = {}
    for nombre, reg in regiones.items():
        datos = {m: {} for m in meses}
        for var, (fn, bandas) in funciones.items():
            if nombre == "amgr" and var == "grace":
                continue  # un mascón de GRACE mide ~300 km: no dice nada del Gran Resistencia
            desde_v, esc_min, tanda = PEDIDOS[var]
            esc_v = max(c["escala_m"][nombre], esc_min)
            if nombre == "cuenca":
                tanda = max(1, tanda // 4)  # la cuenca es 2.500 veces más grande
            # Lo ya bajado se reusa (la corrida se puede retomar si Earth Engine corta).
            p = cache_dir / f"{nombre}_{var}.json" if cache_dir else None
            previo = leer_json(p) if p and p.exists() else {}
            faltan = [m for m in meses if m >= desde_v and (m not in previo or m in refrescar)]
            print(f"  {nombre}: {var} ({len(faltan)} meses por pedir)…")
            if faltan:
                previo.update(_mensual(ee, faltan, reg, esc_v, fn, bandas, tanda))
                if p:
                    escribir_json(p, previo, indent=None)
            for m, v in previo.items():
                if m in datos:
                    datos[m].update(v)
        out[nombre] = datos
    lat = {"amgr": c["amgr"]["lat"],
           "cuenca": regiones["cuenca"].centroid(1000).coordinates().get(1).getInfo()}
    return {"meses": meses, "regiones": out, "latitud": lat, "subcuencas": n_sub}


# ------------------------------------------------------------------------- Barranqueras (INA)

def alturas_ina(cfg: dict, desde_anio: int, previas: dict | None = None) -> dict:
    """Altura diaria del Paraná en Barranqueras {AAAA-MM-DD: m}. Reusa lo guardado salvo el último año."""
    c = cfg["ninos"]
    datos = dict(previas or {})
    hoy = date.today()
    ya = {d[:4] for d in datos}
    for a in range(desde_anio, hoy.year + 1):
        if str(a) in ya and a < hoy.year - 1:
            continue  # los años cerrados no cambian: se reusan
        r = requests.get(c["ina_url"].format(serie=c["ina_serie"]),
                         params={"timestart": f"{a}-01-01", "timeend": f"{a}-12-31T23:59:59"},
                         headers={"User-Agent": "elnino-chaco (estudio historico)"}, timeout=120)
        r.raise_for_status()
        anio = {}
        for o in r.json():
            if o.get("valor") is None:
                continue
            # La fecha es la del día de la lectura; con dos lecturas en el día, la mayor.
            dia = o["timestart"][:10]
            anio[dia] = max(float(o["valor"]), anio.get(dia, -99.0))
        datos = {d: h for d, h in datos.items() if d[:4] != str(a)} | anio
    return dict(sorted(datos.items()))


def altura_mensual(diaria: dict, cotas: dict) -> dict:
    por = {}
    for d, h in diaria.items():
        por.setdefault(d[:7], []).append(h)
    return {m: {"media": round(sum(v) / len(v), 2), "maxima": max(v), "dias": len(v),
                "dias_alerta": sum(h >= cotas["alerta"] for h in v),
                "dias_evacuacion": sum(h >= cotas["evacuacion"] for h in v)}
            for m, v in por.items()}


# ------------------------------------------------------------------------- índices

def _dias_mes(mes: str) -> int:
    a, m = map(int, mes.split("-"))
    return calendar.monthrange(a, m)[1]


def indices(series: dict, cfg: dict) -> dict:
    """Agrega SPI, SPEI y anomalías a cada región. Un mes incompleto (CHIRPS o ERA5) queda sin dato."""
    c = cfg["ninos"]
    ref = tuple(c["referencia"])
    meses = series["meses"]
    me = [int(m[5:]) for m in meses]
    an = [int(m[:4]) for m in meses]
    out = {}
    for reg, datos in series["regiones"].items():
        fila = [datos.get(m, {}) for m in meses]
        ll = [d.get("lluvia") if d.get("dias_lluvia") == _dias_mes(m) else None for d, m in zip(fila, meses)]
        etp = [spi.hargreaves(d["tmin"], d["tmax"], series["latitud"][reg], a, mm)
               if d.get("tmin") is not None and d.get("tmax") is not None and d.get("dias_temp") == _dias_mes(m) else None
               for d, m, a, mm in zip(fila, meses, an, me)]
        r = {"lluvia": [None if x is None else round(x, 1) for x in ll],
             "etp": [None if x is None else round(x, 1) for x in etp]}
        for k in c["escalas"]:
            r[f"spi_{k}"] = spi.spi(ll, me, an, k, ref)
            r[f"spei_{k}"] = spi.spei(ll, etp, me, an, k, ref)
        r["suelo_z"] = spi.anomalia_estandarizada([d.get("suelo") for d in fila], me, an, ref)
        r["smap_z"] = spi.anomalia_estandarizada([d.get("smap") for d in fila], me, an, tuple(c["referencia_smap"]))
        if any(d.get("grace_cm") is not None for d in fila):
            r["grace_cm"] = [None if d.get("grace_cm") is None else round(d["grace_cm"], 1) for d in fila]
        out[reg] = r
    return out


# ------------------------------------------------------------------------- análisis

def _valor(ind, reg, var, i):
    s = ind.get(reg, {}).get(var)
    return None if s is None or i is None or not 0 <= i < len(s) else s[i]


def _ultimo_con_dato(ind, reg, var, hasta_i):
    s = ind.get(reg, {}).get(var) or []
    for i in range(min(hasta_i, len(s) - 1), -1, -1):
        if s[i] is not None:
            return i
    return None


def _estado(ind, alt_m, meses, i, mes):
    """Estado hídrico en un mes: índices de las dos regiones y altura del río."""
    e = {}
    for reg in ind:
        e[reg] = {v: _valor(ind, reg, v, i) for v in ind[reg] if v not in ("lluvia", "etp")}
    h = alt_m.get(mes)
    e["rio"] = {"media": h["media"], "maxima": h["maxima"]} if h else None
    return e


def analizar(cfg: dict, ind: dict, meses: list[str], alt_m: dict, episodios: list[dict]) -> dict:
    c = cfg["ninos"]
    pos = {m: i for i, m in enumerate(meses)}
    antes, despues, imp = c["ventana"]["antes"], c["ventana"]["despues"], c["impacto_meses"]
    elegidos = [e for e in episodios if e["anio"] in c["eventos"] or e["en_curso"]]
    sal = []
    for e in elegidos:
        m0 = e["inicio"]
        rel = list(range(-antes, despues + 1))
        mm = [mas_meses(m0, r) for r in rel]
        tray = {reg: {v: [_valor(ind, reg, v, pos.get(m)) for m in mm] for v in ind[reg] if v not in ("etp",)} for reg in ind}
        tray["rio"] = {k: [(alt_m.get(m) or {}).get(k) for m in mm] for k in ("media", "maxima", "dias_alerta", "dias_evacuacion")}
        partida = _estado(ind, alt_m, meses, pos.get(m0), m0)
        # Impacto: del mes 0 al mes `imp` (o hasta hoy si está en curso)
        tramo = [mas_meses(m0, r) for r in range(0, imp + 1)]
        tramo = [m for m in tramo if m in pos or m in alt_m]
        rio = [(m, alt_m[m]) for m in tramo if m in alt_m]
        impacto = {
            "rio_max": max((x["maxima"] for _, x in rio), default=None),
            "rio_max_mes": max(rio, key=lambda t: t[1]["maxima"])[0] if rio else None,
            "dias_alerta": sum(x["dias_alerta"] for _, x in rio),
            "dias_evacuacion": sum(x["dias_evacuacion"] for _, x in rio),
        }
        for reg in ind:
            for v in ("spi_6", "spei_6", "suelo_z"):
                vals = [(m, _valor(ind, reg, v, pos.get(m))) for m in tramo]
                vals = [(m, x) for m, x in vals if x is not None]
                if vals:
                    mx = max(vals, key=lambda t: t[1])
                    impacto[f"{reg}_{v}_max"], impacto[f"{reg}_{v}_max_mes"] = mx[1], mx[0]
        sal.append({**e, "mes_0": m0, "partida": partida, "impacto": impacto,
                    "trayectoria": {"meses_relativos": rel, "meses": mm, **tray}})

    actual = next((e for e in sal if e["en_curso"]), None)
    comparacion = None
    if actual:
        # Hasta dónde hay datos: el último mes con SPI de la cuenca (CHIRPS tarda un mes y medio)
        i_ult = _ultimo_con_dato(ind, "cuenca", "spi_6", len(meses) - 1)
        mes_ult = meses[i_ult] if i_ult is not None else None
        rel_ult = _rel(actual["mes_0"], mes_ult) if mes_ult else None
        pasados = [e for e in sal if not e["en_curso"]]
        comparacion = {
            "mes_ultimo_dato": mes_ult, "mes_relativo": rel_ult,
            "hoy": _estado(ind, alt_m, meses, i_ult, mes_ult) if mes_ult else None,
            "mismo_momento": {e["nombre"]: _estado(ind, alt_m, meses, pos.get(mas_meses(e["mes_0"], rel_ult)), mas_meses(e["mes_0"], rel_ult))
                              for e in pasados} if rel_ult is not None else {},
            "parecidos": parecidos(actual["partida"], {e["nombre"]: e["partida"] for e in pasados}, alt_m),
        }
    return {"eventos": sal, "actual": comparacion}


def _rel(m0: str, m: str) -> int:
    a0, b0 = map(int, m0.split("-"))
    a, b = map(int, m.split("-"))
    return (a - a0) * 12 + (b - b0)


def parecidos(partida: dict, pasados: dict, alt_m: dict) -> list[dict]:
    """Niños pasados ordenados por distancia del punto de partida al del actual.

    Usa SPI-12, SPEI-12 y humedad del suelo de las dos regiones (ya estandarizados) y
    la altura media del río estandarizada con el desvío de toda la serie.
    """
    alturas = [x["media"] for x in alt_m.values()]
    mu = sum(alturas) / len(alturas) if alturas else 0
    sd = math.sqrt(sum((h - mu) ** 2 for h in alturas) / len(alturas)) if alturas else 1

    def vector(p):
        v = {}
        for reg in ("amgr", "cuenca"):
            for var in VARIABLES_PARTIDA:
                x = (p.get(reg) or {}).get(var)
                if x is not None:
                    v[f"{reg}_{var}"] = x
        if p.get("rio"):
            v["rio"] = (p["rio"]["media"] - mu) / sd
        return v

    va = vector(partida)
    out = []
    for nombre, p in pasados.items():
        vp = vector(p)
        comunes = [k for k in va if k in vp]
        if not comunes:
            continue
        d = math.sqrt(sum((va[k] - vp[k]) ** 2 for k in comunes) / len(comunes))
        out.append({"nombre": nombre, "distancia": round(d, 2), "variables": len(comunes)})
    return sorted(out, key=lambda x: x["distancia"])


# ------------------------------------------------------------------------- comando

def correr(cfg: dict, sin_gee: bool = False) -> dict:
    c = cfg["ninos"]
    hoy = date.today()
    hasta = mas_meses(f"{hoy.year}-{hoy.month:02d}", -1)  # el mes en curso todavía no tiene datos
    p_series = ruta(cfg, "intermedio", "ninos_series.json")
    p_ina = ruta(cfg, "intermedio", "barranqueras_diaria.json")

    print("ONI de NOAA CPC…")
    serie_oni = oni.parsear(oni.descargar(cfg["fuentes"]["oni"]))
    eps = episodios_nino(serie_oni, cfg["umbrales"]["oni_umbral"], cfg["umbrales"]["oni_temporadas_minimas"])

    if sin_gee:
        series = leer_json(p_series)
    else:
        print(f"Series mensuales {c['desde']} a {hasta} en Earth Engine (tarda varios minutos)…")
        series = series_gee(cfg, c["desde"], hasta, ruta(cfg, "intermedio", "ninos_gee"))
        escribir_json(p_series, series, indent=None)

    print("Alturas de Barranqueras (INA)…")
    try:
        previas = leer_json(p_ina)
    except FileNotFoundError:
        previas = {}
    diaria = alturas_ina(cfg, int(c["desde"][:4]), previas)
    escribir_json(p_ina, diaria, indent=None)
    alt_m = altura_mensual(diaria, c["cotas"])

    ind = indices(series, cfg)
    res = analizar(cfg, ind, series["meses"], alt_m, eps)
    salida = {
        "generado": hoy.isoformat(),
        "metodo": {
            "regiones": {"amgr": f"Gran Resistencia: círculo de {c['amgr']['radio_km']} km alrededor del centro",
                         "cuenca": f"Cuenca del Paraná y el Paraguay hasta Barranqueras (HydroBASINS nivel {c['cuenca']['nivel_hybas']}, {series.get('subcuencas')} subcuencas)"},
            "referencia": c["referencia"], "referencia_smap": c["referencia_smap"],
            "mes_0": "mes central del primer trimestre del episodio con ONI ≥ +0,5 °C",
            "impacto_meses": c["impacto_meses"], "cotas": c["cotas"],
            "fuentes": ["CHIRPS (UCSB-CHG)", "ERA5-Land (ECMWF/Copernicus)", "SMAP L4 (NASA)",
                        "GRACE y GRACE-FO, mascones JPL RL06.3 v04 (NASA)", "INA / Prefectura Naval (Barranqueras)", "ONI (NOAA CPC)"],
        },
        "oni": [{"mes": mes_central(s["temporada"], s["anio"]), "valor": s["anom"]} for s in serie_oni if s["anio"] >= int(c["desde"][:4])],
        **res,
    }
    escribir_json(ruta(cfg, "publicacion", c["publicacion"]), salida, indent=None)
    return salida

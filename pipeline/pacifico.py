"""Temperatura del mar para la página "Cómo llega El Niño a Chaco".

Fuente: NOAA OISST v2.1, análisis diario preliminar (NRT), servido por el ERDDAP de NOAA CoastWatch.
Se guarda la anomalía respecto de 1991–2020 en una grilla de 1° (cada 4 celdas de la original de 0,25°).

Cada imagen es un PNG en escala de grises de 360 × 180 (norte arriba, longitud 0–360 desde Greenwich):
    gris = (anomalía + 5) / 10 · 254, recortado a ±5 °C; 255 = tierra o hielo.
La web lo colorea con su propia paleta. Se guardan:
    - el último día disponible (llega con unos 2 días de atraso);
    - un cuadro por semana de los últimos 6 meses, para animar el movimiento del agua caliente.
Los cuadros semanales caen siempre en lunes, así que cada día solo se descarga lo nuevo.
El índice también trae la serie de Niño 3.4 de cada cuadro, para el gráfico de la página de inicio.
El valor se calcula con la grilla original al descargar cada cuadro y se conserva entre corridas
(`previos`); solo si falta se estima desde el PNG, que subestima los valores muy altos por el recorte a ±5 °C.
"""

from datetime import date, timedelta
import time
from io import StringIO

import numpy as np
import requests

RANGO = 5.0
SIN_DATO = 255
PASO = 4  # 0,25° · 4 = 1°
LUNES_BASE = date(2020, 1, 6)
SEMANAS = 26
NINO34 = {"lat": (-5, 5), "lon": (190, 240)}  # 5°N–5°S, 170°O–120°O


def url(base: str, fecha: str | None = None) -> str:
    t = "(last)" if fecha is None else f"({fecha}T12:00:00Z)"
    return (f"{base}.csv?anom[{t}][(0.0)][(-89.875):{PASO}:(89.875)][(0.125):{PASO}:(359.875)]")


def parsear_csv(texto: str) -> tuple[str, np.ndarray]:
    """CSV de ERDDAP → (fecha AAAA-MM-DD, grilla [lat, lon] con lat de sur a norte)."""
    lineas = texto.splitlines()
    if not lineas or not lineas[0].startswith("time"):
        raise ValueError("Respuesta inesperada de ERDDAP: " + texto[:200])
    datos = np.genfromtxt(StringIO("\n".join(lineas[2:])), delimiter=",", usecols=(2, 3, 4))
    fecha = lineas[2].split(",")[0][:10]
    lats, lons = np.unique(datos[:, 0]), np.unique(datos[:, 1])
    grilla = np.full((lats.size, lons.size), np.nan)
    i = np.searchsorted(lats, datos[:, 0])
    j = np.searchsorted(lons, datos[:, 1])
    grilla[i, j] = datos[:, 2]
    return fecha, grilla


def a_gris(grilla: np.ndarray) -> np.ndarray:
    """Grilla de anomalías (sur → norte) → imagen uint8 (norte arriba)."""
    g = np.clip((grilla + RANGO) / (2 * RANGO) * 254, 0, 254)
    img = np.where(np.isnan(grilla), SIN_DATO, np.round(g)).astype(np.uint8)
    return img[::-1]


def nino34(grilla: np.ndarray) -> float:
    """Promedio de la anomalía en la región Niño 3.4 (grilla de 1°, lat −89,5…89,5, lon 0,5…359,5)."""
    lats = np.arange(grilla.shape[0]) * (180 / grilla.shape[0]) - 90 + 90 / grilla.shape[0]
    lons = np.arange(grilla.shape[1]) * (360 / grilla.shape[1]) + 180 / grilla.shape[1]
    fi = (lats >= NINO34["lat"][0]) & (lats <= NINO34["lat"][1])
    co = (lons >= NINO34["lon"][0]) & (lons <= NINO34["lon"][1])
    return round(float(np.nanmean(grilla[np.ix_(fi, co)])), 2)


def de_gris(img: np.ndarray) -> np.ndarray:
    """Inversa de `a_gris`: imagen uint8 (norte arriba) → grilla de anomalías (sur → norte)."""
    g = img[::-1].astype(float)
    return np.where(g == SIN_DATO, np.nan, g / 254 * (2 * RANGO) - RANGO)


def fechas_semanales(ultima: date, semanas: int = SEMANAS) -> list[str]:
    """Lunes de las últimas `semanas` semanas hasta `ultima` (inclusive), de más viejo a más nuevo."""
    desfase = (ultima - LUNES_BASE).days % 7
    lunes = ultima - timedelta(days=desfase)
    return [(lunes - timedelta(weeks=k)).isoformat() for k in range(semanas - 1, -1, -1)]


def descargar_erddap(base: str, fecha: str | None = None) -> tuple[str, np.ndarray]:
    ultimo_error = None
    for intento in range(3):
        try:
            r = requests.get(url(base, fecha), timeout=180, headers={"User-Agent": "elnino-chaco"})
            r.raise_for_status()
            return parsear_csv(r.text)
        except requests.RequestException as e:
            ultimo_error = e
            time.sleep(10 * (intento + 1))
    raise ultimo_error


def descargar_psl(plantilla: str, fecha: str | None = None) -> tuple[str, np.ndarray]:
    """Respaldo: archivos anuales de anomalía diaria de NOAA PSL por OPeNDAP (misma fuente, OISST v2.1)."""
    from .atmosfera import abrir_opendap

    anio = date.today().year if fecha is None else int(fecha[:4])
    try:
        ds = abrir_opendap(plantilla.format(anio=anio))
    except OSError:
        if fecha is not None:
            raise
        ds = abrir_opendap(plantilla.format(anio=anio - 1))  # primeros días de enero
    da = ds["anom"]
    if fecha is None:
        da = da.isel(time=-1)
    else:
        da = da.sel(time=np.datetime64(fecha), method="nearest")
    da = da.isel(lat=slice(0, None, PASO), lon=slice(0, None, PASO)).load()
    if float(da["lat"][0]) > float(da["lat"][-1]):
        da = da.sortby("lat")
    return str(da["time"].values)[:10], np.asarray(da.values, dtype=float)


def descargar(fuentes: dict, fecha: str | None = None) -> tuple[str, np.ndarray]:
    try:
        return descargar_erddap(fuentes["oisst_erddap"], fecha)
    except requests.RequestException as e:
        print(f"  ERDDAP no respondió ({e.__class__.__name__}); uso NOAA PSL")
        return descargar_psl(fuentes["oisst_psl"], fecha)


def actualizar(cfg: dict, carpeta, fuentes: dict, previos: dict[str, float] | None = None) -> dict:
    """Descarga lo que falta, borra cuadros viejos y devuelve el índice para la web.

    `previos`: {fecha: niño 3.4} de la corrida anterior, para no perder los valores exactos.
    """
    from PIL import Image

    carpeta.mkdir(parents=True, exist_ok=True)
    exactos = dict(previos or {})
    ultima, grilla = descargar(fuentes)
    Image.fromarray(a_gris(grilla)).save(carpeta / f"{ultima}.png", optimize=True)
    exactos[ultima] = nino34(grilla)
    semanales = fechas_semanales(date.fromisoformat(ultima))
    for f in semanales:
        if not (carpeta / f"{f}.png").exists():
            fecha_real, g = descargar(fuentes, f)
            Image.fromarray(a_gris(g)).save(carpeta / f"{f}.png", optimize=True)
            exactos[f] = nino34(g)
            print(f"  cuadro {f} (dato del {fecha_real})")
    # Cuadros guardados sin valor exacto (corridas anteriores a la serie): se vuelven a pedir una vez
    for f in semanales:
        if f not in exactos:
            try:
                exactos[f] = nino34(descargar(fuentes, f)[1])
            except Exception as e:  # noqa: BLE001
                print(f"  sin valor exacto para {f} ({e.__class__.__name__}); se estima desde el PNG")
    vigentes = set(semanales) | {ultima}
    for png in carpeta.glob("*.png"):
        if png.stem not in vigentes:
            png.unlink()
    # Los estimados desde el PNG quedan marcados para no tomarlos como exactos en la próxima corrida
    serie = [{"fecha": f, "nino34": exactos[f]} if f in exactos else
             {"fecha": f, "nino34": nino34(de_gris(np.asarray(Image.open(carpeta / f"{f}.png")))), "estimado": True}
             for f in sorted(vigentes)]
    return {
        "fuente": "NOAA OISST v2.1 (preliminar), anomalía diaria respecto de 1991–2020",
        "ultimo": ultima,
        "nino34": nino34(grilla),
        "escala": {"min": -RANGO, "max": RANGO, "sin_dato": SIN_DATO, "resolucion_grados": 1},
        "cuadros": sorted(vigentes),
        "serie": serie,
    }

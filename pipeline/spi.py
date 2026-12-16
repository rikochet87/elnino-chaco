"""Índices de sequía y exceso: SPI y SPEI, y anomalías estandarizadas.

Sin dependencias además de la biblioteca estándar, para que corra igual en la PC
y en GitHub Actions.

SPI (McKee et al. 1993): lluvia acumulada en k meses; para cada mes del año se
ajusta una distribución gamma sobre el período de referencia (con la probabilidad
de cero aparte) y la probabilidad acumulada se pasa a la normal estándar.

SPEI (Vicente-Serrano et al. 2010): lo mismo con el balance lluvia menos
evapotranspiración potencial, ajustado con una log-logística de tres parámetros
(logística generalizada de Hosking) por L-momentos, como el paquete SPEI de R.

Escala de interpretación (McKee): ≥ 2 extremadamente húmedo, 1,5 a 2 muy húmedo,
1 a 1,5 moderadamente húmedo, −1 a 1 normal, y lo simétrico para seco.

Las series son listas mensuales consecutivas (None si falta el dato); `meses` es
el mes del año (1-12) de cada posición.
"""

import math
from statistics import NormalDist

_N = NormalDist()
LIMITE = 3.09  # el índice se acota a ±3,09 (probabilidad 0,001), como el paquete SPEI


# --- Funciones especiales ----------------------------------------------------------

def gamma_cdf(x: float, alfa: float, beta: float) -> float:
    """Distribución gamma acumulada (forma alfa, escala beta): gamma incompleta regularizada."""
    if x <= 0:
        return 0.0
    z = x / beta
    if z < alfa + 1:  # serie
        suma = termino = 1.0 / alfa
        a = alfa
        for _ in range(500):
            a += 1
            termino *= z / a
            suma += termino
            if abs(termino) < abs(suma) * 1e-14:
                break
        return suma * math.exp(-z + alfa * math.log(z) - math.lgamma(alfa))
    # fracción continua (Lentz)
    tiny = 1e-300
    b = z + 1 - alfa
    c = 1 / tiny
    d = 1 / b
    h = d
    for i in range(1, 500):
        an = -i * (i - alfa)
        b += 2
        d = an * d + b
        d = tiny if abs(d) < tiny else d
        c = b + an / c
        c = tiny if abs(c) < tiny else c
        d = 1 / d
        delta = d * c
        h *= delta
        if abs(delta - 1) < 1e-14:
            break
    return 1 - math.exp(-z + alfa * math.log(z) - math.lgamma(alfa)) * h


def _a_normal(p: float) -> float:
    p = min(max(p, 1e-6), 1 - 1e-6)
    return max(-LIMITE, min(LIMITE, _N.inv_cdf(p)))


# --- Ajustes -------------------------------------------------------------------------

def ajuste_gamma(valores: list[float]) -> dict | None:
    """Gamma por máxima verosimilitud aproximada de Thom, con la fracción de ceros aparte."""
    v = [x for x in valores if x is not None]
    if len(v) < 10:
        return None
    pos = [x for x in v if x > 0]
    q = 1 - len(pos) / len(v)
    if len(pos) < 5:
        return {"q": q, "alfa": None, "beta": None}
    media = sum(pos) / len(pos)
    a = math.log(media) - sum(math.log(x) for x in pos) / len(pos)
    if a <= 0:  # todos iguales
        return {"q": q, "alfa": None, "beta": None}
    alfa = (1 + math.sqrt(1 + 4 * a / 3)) / (4 * a)
    return {"q": q, "alfa": alfa, "beta": media / alfa}


def ajuste_loglogistica(valores: list[float]) -> dict | None:
    """Log-logística de tres parámetros, como logística generalizada (Hosking) por L-momentos.

    Es la parametrización que usa el paquete SPEI de R (lmomco::parglo). La fórmula
    original de Vicente-Serrano et al. (2010) solo vale con asimetría positiva; esta
    sirve también para balances con asimetría negativa, comunes en meses secos.
    """
    v = sorted(x for x in valores if x is not None)
    n = len(v)
    if n < 10:
        return None
    # Momentos ponderados por probabilidad b_r = E[x F^r], estimador insesgado.
    b0 = sum(v) / n
    b1 = sum(v[i] * i for i in range(n)) / (n * (n - 1))
    b2 = sum(v[i] * i * (i - 1) for i in range(n)) / (n * (n - 1) * (n - 2))
    l1, l2, l3 = b0, 2 * b1 - b0, 6 * b2 - 6 * b1 + b0
    if l2 <= 0:
        return None
    k = -l3 / l2
    if abs(k) <= 1e-6:
        return {"xi": l1, "alfa": l2, "k": 0.0}
    kk = k * math.pi / math.sin(k * math.pi)
    alfa = l2 / kk
    return {"xi": l1 - alfa * (1 / k - kk / k), "alfa": alfa, "k": k}


def loglogistica_cdf(x: float, p: dict) -> float:
    y = (x - p["xi"]) / p["alfa"]
    if p["k"]:
        arg = 1 - p["k"] * y
        if arg <= 0:  # fuera del soporte: más allá del límite superior (k > 0) o inferior (k < 0)
            return 1.0 if p["k"] > 0 else 0.0
        y = -math.log(arg) / p["k"]
    return 1 / (1 + math.exp(-y)) if y > -700 else 0.0


# --- Acumulados e índices -------------------------------------------------------------

def acumular(serie: list[float | None], k: int) -> list[float | None]:
    """Suma móvil de k meses que termina en cada mes (None si falta alguno)."""
    out = []
    for i in range(len(serie)):
        tramo = serie[i - k + 1:i + 1] if i >= k - 1 else None
        out.append(None if tramo is None or any(x is None for x in tramo) else sum(tramo))
    return out


def _por_mes(acum, meses, anios, referencia):
    a0, a1 = referencia
    grupos = {m: [] for m in range(1, 13)}
    for x, m, a in zip(acum, meses, anios):
        if x is not None and a0 <= a <= a1:
            grupos[m].append(x)
    return grupos


def spi(lluvia, meses, anios, k: int, referencia=(1991, 2020)) -> list[float | None]:
    """SPI de k meses."""
    acum = acumular(lluvia, k)
    ajustes = {m: ajuste_gamma(v) for m, v in _por_mes(acum, meses, anios, referencia).items()}
    out = []
    for x, m in zip(acum, meses):
        aj = ajustes[m]
        if x is None or aj is None:
            out.append(None)
            continue
        q = aj["q"]
        g = gamma_cdf(x, aj["alfa"], aj["beta"]) if aj["alfa"] and x > 0 else 0.0
        out.append(round(_a_normal(q + (1 - q) * g), 3))
    return out


def spei(lluvia, etp, meses, anios, k: int, referencia=(1991, 2020)) -> list[float | None]:
    """SPEI de k meses con el balance lluvia − evapotranspiración potencial."""
    balance = [None if p is None or e is None else p - e for p, e in zip(lluvia, etp)]
    acum = acumular(balance, k)
    ajustes = {m: ajuste_loglogistica(v) for m, v in _por_mes(acum, meses, anios, referencia).items()}
    out = []
    for x, m in zip(acum, meses):
        aj = ajustes[m]
        out.append(None if x is None or aj is None else round(_a_normal(loglogistica_cdf(x, aj)), 3))
    return out


def anomalia_estandarizada(serie, meses, anios, referencia=(1991, 2020)) -> list[float | None]:
    """(valor − media del mes) / desvío del mes, sobre el período de referencia."""
    grupos = _por_mes(serie, meses, anios, referencia)
    est = {}
    for m, v in grupos.items():
        if len(v) >= 3:
            media = sum(v) / len(v)
            desvio = math.sqrt(sum((x - media) ** 2 for x in v) / (len(v) - 1))
            est[m] = (media, desvio)
    out = []
    for x, m in zip(serie, meses):
        if x is None or m not in est or not est[m][1]:
            out.append(None)
        else:
            out.append(round((x - est[m][0]) / est[m][1], 3))
    return out


def hargreaves(tmin_c: float, tmax_c: float, lat_grados: float, anio: int, mes: int) -> float:
    """Evapotranspiración potencial mensual (mm) por Hargreaves-Samani (FAO-56, ec. 52).

    Usa la radiación extraterrestre del día central del mes (FAO-56, ec. 21).
    """
    dias = (31, 29 if anio % 4 == 0 and (anio % 100 or anio % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)[mes - 1]
    j = sum((31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)[:mes - 1]) + 15
    fi = math.radians(lat_grados)
    dr = 1 + 0.033 * math.cos(2 * math.pi * j / 365)
    dec = 0.409 * math.sin(2 * math.pi * j / 365 - 1.39)
    ws = math.acos(max(-1.0, min(1.0, -math.tan(fi) * math.tan(dec))))
    ra = 24 * 60 / math.pi * 0.082 * dr * (ws * math.sin(fi) * math.sin(dec) + math.cos(fi) * math.cos(dec) * math.sin(ws))
    tmedia = (tmin_c + tmax_c) / 2
    diaria = 0.0023 * 0.408 * ra * (tmedia + 17.8) * math.sqrt(max(tmax_c - tmin_c, 0.0))
    return diaria * dias

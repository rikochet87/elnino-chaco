"""Estudio histórico de los Niños (pipeline/ninos.py), sin Earth Engine ni red."""

import random

import pytest

from pipeline import ninos, oni
from pipeline.comun import cargar_config

CFG = cargar_config()


def test_meses_y_nombres():
    assert ninos.meses_entre("2023-11", "2024-02") == ["2023-11", "2023-12", "2024-01", "2024-02"]
    assert ninos.mas_meses("2023-11", 3) == "2024-02"
    assert ninos.mas_meses("2024-02", -14) == "2022-12"
    assert ninos.mes_central("DJF", 1998) == "1998-01"
    assert ninos.mes_central("NDJ", 1997) == "1997-12"
    assert ninos.mes_central("AMJ", 1997) == "1997-05"
    assert ninos.verano("2015-11") == 2015 and ninos.verano("2016-01") == 2015 and ninos.verano("2016-07") == 2016


def _oni(tramos):
    """Serie ONI desde ene-2013: tramos [(n_trimestres, valor)]."""
    serie, i = [], 0
    for n, v in tramos:
        for _ in range(n):
            serie.append({"temporada": oni.TEMPORADAS[i % 12], "anio": 2013 + i // 12, "anom": v})
            i += 1
    return serie


def test_episodio_se_nombra_por_el_verano_del_pico():
    # Empieza en SON 2014 (como el de 2015-16) y su pico es NDJ 2015
    s = _oni([(21, 0.0), (12, 0.7), (2, 1.0), (1, 2.6), (6, 1.0), (10, 0.0)])
    ep = ninos.episodios_nino(s, 0.5, 5)
    assert len(ep) == 1
    e = ep[0]
    assert e["inicio"] == "2014-10" and e["nombre"] == "2015-16" and e["anio"] == 2015
    assert e["intensidad"] == "muy fuerte" and not e["en_curso"]


def test_nino_en_curso_aunque_sea_corto():
    s = _oni([(30, 0.0), (3, 0.9)])  # tres trimestres sobre +0,5: todavía no es episodio para NOAA
    ep = ninos.episodios_nino(s, 0.5, 5)
    assert len(ep) == 1 and ep[0]["en_curso"] and ep[0]["fin"] is None


def test_altura_mensual():
    d = {"2023-11-01": 5.9, "2023-11-02": 6.2, "2023-11-03": 6.6, "2023-12-01": 4.0}
    m = ninos.altura_mensual(d, {"alerta": 6.0, "evacuacion": 6.5})
    assert m["2023-11"] == {"media": 6.23, "maxima": 6.6, "dias": 3, "dias_alerta": 2, "dias_evacuacion": 1}
    assert m["2023-12"]["dias_alerta"] == 0


def _series(desde="1981-01", hasta="2026-10", semilla=2):
    rnd = random.Random(semilla)
    meses = ninos.meses_entre(desde, hasta)
    reg = {}
    for nombre in ("amgr", "cuenca"):
        d = {}
        for m in meses:
            mes = int(m[5:])
            verano = mes in (11, 12, 1, 2, 3)
            d[m] = {"lluvia": rnd.gammavariate(2, (150 if verano else 40) / 2), "dias_lluvia": ninos._dias_mes(m),
                    "tmin": 20 if verano else 10, "tmax": 32 if verano else 22, "dias_temp": ninos._dias_mes(m),
                    "suelo": 0.3 + rnd.gauss(0, 0.03), "smap": 0.3 if m >= "2015-04" else None,
                    "grace_cm": rnd.gauss(0, 5) if nombre == "cuenca" and m >= "2002-04" else None}
        reg[nombre] = d
    return {"meses": meses, "regiones": reg, "latitud": {"amgr": -27.46, "cuenca": -22.0}, "subcuencas": 7}


def test_indices_y_mes_incompleto():
    s = _series()
    s["regiones"]["amgr"]["2026-10"]["dias_lluvia"] = 20  # CHIRPS todavía incompleto
    ind = ninos.indices(s, CFG)
    for reg in ("amgr", "cuenca"):
        for k in (6, 12, 24):
            assert f"spi_{k}" in ind[reg] and f"spei_{k}" in ind[reg]
    assert ind["amgr"]["lluvia"][-1] is None and ind["amgr"]["spi_6"][-1] is None
    assert ind["cuenca"]["spi_6"][-1] is not None
    assert "grace_cm" in ind["cuenca"] and "grace_cm" not in ind["amgr"]
    assert ind["amgr"]["spi_24"][22] is None and ind["amgr"]["spi_24"][23] is not None


def test_analisis_partida_impacto_y_parecidos():
    s = _series()
    ind = ninos.indices(s, CFG)
    eps = [
        {"nombre": "1997-98", "anio": 1997, "inicio": "1997-05", "fin": "1998-05", "pico_oni": 2.4, "pico_mes": "1997-12", "intensidad": "muy fuerte", "en_curso": False},
        {"nombre": "2009-10", "anio": 2009, "inicio": "2009-07", "fin": "2010-03", "pico_oni": 1.6, "pico_mes": "2009-12", "intensidad": "fuerte", "en_curso": False},
        {"nombre": "2026-27", "anio": 2026, "inicio": "2026-05", "fin": None, "pico_oni": 2.7, "pico_mes": None, "intensidad": "muy fuerte", "en_curso": True},
    ]
    diaria = {}
    for m in s["meses"]:
        h = 8.0 if m in ("1998-04", "1998-05") else 4.0
        for dia in range(1, 6):
            diaria[f"{m}-{dia:02d}"] = h
    alt = ninos.altura_mensual(diaria, CFG["ninos"]["cotas"])
    r = ninos.analizar(CFG, ind, s["meses"], alt, eps)
    nombres = [e["nombre"] for e in r["eventos"]]
    assert nombres == ["1997-98", "2026-27"]  # 2009-10 no está en la lista de eventos
    e = r["eventos"][0]
    assert e["mes_0"] == "1997-05"
    assert e["impacto"]["rio_max"] == 8.0 and e["impacto"]["rio_max_mes"] == "1998-04"
    assert e["impacto"]["dias_evacuacion"] == 10
    t = e["trayectoria"]
    assert len(t["meses_relativos"]) == len(t["meses"]) == 31 and t["meses"][12] == "1997-05"
    assert len(t["cuenca"]["spi_12"]) == 31
    assert e["partida"]["cuenca"]["spi_12"] == ind["cuenca"]["spi_12"][s["meses"].index("1997-05")]
    a = r["actual"]
    assert a["mes_ultimo_dato"] == "2026-10" and a["mes_relativo"] == 5
    assert set(a["mismo_momento"]) == {"1997-98"}
    assert a["parecidos"][0]["nombre"] == "1997-98" and a["parecidos"][0]["variables"] >= 6


def test_parecidos_ordena_por_distancia():
    alt = {"2000-01": {"media": 3.0}, "2000-02": {"media": 5.0}}
    hoy = {"amgr": {"spi_12": 1.0, "spei_12": 1.0, "suelo_z": 1.0}, "cuenca": {"spi_12": 2.0}, "rio": {"media": 6.0}}
    pasados = {
        "lejos": {"amgr": {"spi_12": -2.0, "spei_12": -2.0, "suelo_z": -2.0}, "cuenca": {"spi_12": -1.0}, "rio": {"media": 2.0}},
        "cerca": {"amgr": {"spi_12": 0.8, "spei_12": 1.1, "suelo_z": 1.2}, "cuenca": {"spi_12": 1.7}, "rio": {"media": 5.5}},
    }
    p = ninos.parecidos(hoy, pasados, alt)
    assert [x["nombre"] for x in p] == ["cerca", "lejos"]
    assert p[0]["distancia"] < 0.5 and p[0]["variables"] == 5


@pytest.mark.parametrize("ev", CFG["ninos"]["eventos"])
def test_config_eventos_son_veranos(ev):
    assert 1981 <= ev <= 2100

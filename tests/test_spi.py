"""SPI, SPEI y Hargreaves (pipeline/spi.py), sin conexión."""

import math
import random

import pytest

from pipeline import spi


def test_gamma_cdf_casos_cerrados():
    # alfa = 1 es la exponencial; alfa = 2, 1 − e^−z (1 + z)
    for x in (0.1, 1, 3, 10):
        assert spi.gamma_cdf(x, 1, 2) == pytest.approx(1 - math.exp(-x / 2), abs=1e-10)
        z = x / 3
        assert spi.gamma_cdf(x, 2, 3) == pytest.approx(1 - math.exp(-z) * (1 + z), abs=1e-10)
    assert spi.gamma_cdf(0, 2, 3) == 0
    assert spi.gamma_cdf(1e6, 2, 3) == pytest.approx(1)


def test_acumular():
    assert spi.acumular([1, 2, 3, None, 5, 6], 2) == [None, 3, 5, None, None, 11]


def _serie(n_anios=40, desde=1981, semilla=1):
    rnd = random.Random(semilla)
    meses, anios, lluvia = [], [], []
    for a in range(desde, desde + n_anios):
        for m in range(1, 13):
            meses.append(m); anios.append(a)
            # verano lluvioso, invierno seco, con algunos meses en cero
            media = 150 if m in (12, 1, 2, 3) else 40
            lluvia.append(0.0 if rnd.random() < 0.03 else rnd.gammavariate(2, media / 2))
    return lluvia, meses, anios


def test_spi_es_normal_estandar_en_la_referencia():
    ll, me, an = _serie()
    for k in (1, 6, 12):
        s = [x for x, a in zip(spi.spi(ll, me, an, k, (1985, 2020)), an) if x is not None and 1985 <= a <= 2020]
        media = sum(s) / len(s)
        desvio = math.sqrt(sum((x - media) ** 2 for x in s) / len(s))
        assert abs(media) < 0.1, k
        assert 0.85 < desvio < 1.15, k


def test_spi_ordena_igual_que_la_lluvia():
    ll, me, an = _serie()
    s = spi.spi(ll, me, an, 1)
    enero = sorted((x, y) for x, y, m in zip(ll, s, me) if m == 1 and y is not None)
    assert all(b[1] >= a[1] for a, b in zip(enero, enero[1:]))


def test_spi_seco_y_humedo():
    # el último año (2020) queda fuera del período de referencia
    ll, me, an = _serie()
    ref = (1981, 2010)
    ll[-12:] = [0.0] * 12          # un año sin lluvia
    assert spi.spi(ll, me, an, 12, ref)[-1] == -spi.LIMITE
    ll[-6:] = [900.0] * 6          # seis meses muy lluviosos
    assert spi.spi(ll, me, an, 6, ref)[-1] > 2


def test_spei_es_normal_estandar_y_baja_con_mas_evaporacion():
    ll, me, an = _serie()
    etp = [120 if m in (12, 1, 2) else 60 for m in me]
    s = spi.spei(ll, etp, me, an, 6, (1985, 2020))
    for m in range(1, 13):  # cada mes, también los de asimetría negativa
        v = [x for x, mm, a in zip(s, me, an) if mm == m and x is not None and 1985 <= a <= 2020]
        assert abs(sum(v) / len(v)) < 0.15, m
        assert max(abs(x) for x in v) < spi.LIMITE, m
    mas = [e * 1.5 if i >= len(etp) - 6 else e for i, e in enumerate(etp)]
    assert spi.spei(ll, mas, me, an, 6)[-1] < spi.spei(ll, etp, me, an, 6)[-1]


@pytest.mark.parametrize("signo", [1, -1])
def test_loglogistica_con_asimetria_positiva_y_negativa(signo):
    rnd = random.Random(3)
    v = [signo * rnd.gammavariate(2, 30) for _ in range(300)]
    p = spi.ajuste_loglogistica(v)
    assert (p["k"] < 0) == (signo > 0)  # asimetría positiva → k negativo
    xs = sorted(v)
    cdf = [spi.loglogistica_cdf(x, p) for x in xs]
    assert cdf == sorted(cdf) and all(0 <= c <= 1 for c in cdf)
    # la mediana empírica cae cerca de 0,5
    assert abs(spi.loglogistica_cdf(xs[len(xs) // 2], p) - 0.5) < 0.05


def test_anomalia_estandarizada():
    me = [1, 2] * 20
    an = [1991 + i // 2 for i in range(40)]
    serie = [10 + (i % 4) if m == 1 else 100 for i, m in enumerate(me)]
    z = spi.anomalia_estandarizada(serie, me, an)
    assert z[1] is None  # febrero sin variación
    assert sum(x for x, m in zip(z, me) if m == 1) == pytest.approx(0, abs=1e-6)


def test_hargreaves_resistencia():
    # Enero en Resistencia (27,5° S): ~22-33 °C → unos 5,5-7 mm por día
    ene = spi.hargreaves(22, 33, -27.46, 2024, 1)
    jul = spi.hargreaves(9, 21, -27.46, 2024, 7)
    assert 160 < ene < 220
    assert 50 < jul < 100
    assert spi.hargreaves(22, 33, -27.46, 2024, 2) < ene  # febrero tiene menos días

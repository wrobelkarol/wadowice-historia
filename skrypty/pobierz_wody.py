#!/usr/bin/env python3
"""Pobiera wody z OSM (rzeki, potoki, kanały, jeziora, stawy, zbiorniki) i zapisuje dane/geo/wody.geojson.

Surowe odpowiedzi trafiają do .cache_osm/wody_linie.json i wody_zbiorniki.json (jak w pobierz_osm.py).
Uruchamiaj rzadko. Tylko biblioteka standardowa + curl.
"""
import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import geo  # noqa: E402
import pobierz_osm  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache_osm"
WY = ROOT / "dane" / "geo"
BBOX = pobierz_osm.BBOX
TOL = 0.02  # km
MIN_POWIERZCHNIA_KM2 = 0.0002  # pomijamy najmniejsze oczka wodne
DUZE_JEZIORO_KM2 = 0.3  # od tej powierzchni zbiornik jest na mapie od początku

ZAPYTANIA = {
    "wody_linie": f"""[out:json][timeout:180];
way["waterway"~"^(river|stream|canal)$"]({BBOX});
out tags geom;""",
    "wody_zbiorniki": f"""[out:json][timeout:180];
(
  way["natural"="water"]({BBOX});
  rel["natural"="water"]({BBOX});
);
out geom;""",
}


def dane(nazwa):
    plik = CACHE / f"{nazwa}.json"
    if not plik.exists():
        CACHE.mkdir(exist_ok=True)
        print(f"{nazwa}: pobieram", flush=True)
        obj = pobierz_osm.pobierz(ZAPYTANIA[nazwa])
        plik.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
        time.sleep(10)
    return json.loads(plik.read_text(encoding="utf-8"))["elements"]


def uproszczona(geom):
    return [geo.zaokragl(p) for p in geo.uprosc([[g["lon"], g["lat"]] for g in geom], TOL)]


def main():
    linie = {"river": [], "stream": [], "canal": []}
    for w in dane("wody_linie"):
        if "geometry" in w and w["tags"]["waterway"] in linie:
            linie[w["tags"]["waterway"]].append(uproszczona(w["geometry"]))
    def kolekcja(cechy):
        return {"type": "FeatureCollection", "attribution": "© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright", "features": cechy}

    def zapisz(nazwa, cechy):
        WY.mkdir(parents=True, exist_ok=True)
        plik = WY / f"{nazwa}.geojson"
        plik.write_text(json.dumps(kolekcja(cechy), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{nazwa}.geojson: {len(cechy)} cech, {plik.stat().st_size // 1024} KB")

    poligony = []
    for el in dane("wody_zbiorniki"):
        if el["type"] == "way" and "geometry" in el:
            r = uproszczona(el["geometry"])
            if len(r) >= 4 and r[0] == r[-1]:
                poligony.append([r])
        elif el["type"] == "relation":
            zewn = [uproszczona(m["geometry"]) for m in el["members"]
                    if m["type"] == "way" and "geometry" in m and m.get("role") == "outer"]
            for r, zamk in geo.zszyj(zewn):
                if zamk and len(r) >= 4:
                    poligony.append([r])
    pola = [(p, geo.pole_i_srodek(p[0])[0] * 7900) for p in poligony]  # stopnie² -> km² (ok. 50°N)
    duze = [p for p, km2 in pola if km2 >= DUZE_JEZIORO_KM2]
    male = [p for p, km2 in pola if MIN_POWIERZCHNIA_KM2 <= km2 < DUZE_JEZIORO_KM2]

    def cecha(rodzaj, geom_typ, wsp):
        return {"type": "Feature", "geometry": {"type": geom_typ, "coordinates": wsp}, "properties": {"rodzaj": rodzaj}}

    # Plik główny (zawsze ładowany): rzeki i duże jeziora. Plik drobny: potoki, kanały, małe zbiorniki (po przybliżeniu).
    zapisz("wody", [cecha("river", "MultiLineString", linie["river"]), cecha("jezioro", "MultiPolygon", duze)])
    zapisz("wody_drobne", [cecha("stream", "MultiLineString", linie["stream"]), cecha("canal", "MultiLineString", linie["canal"]),
                           cecha("jezioro", "MultiPolygon", male)])


if __name__ == "__main__":
    main()

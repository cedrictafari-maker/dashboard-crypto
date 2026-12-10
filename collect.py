"""Collecteur : interroge les API publiques, ajoute un point à l'historique, écrit data/*.json.
Chaque source est isolée : une panne n'arrête pas les autres. Erreurs listées dans data/status.json."""
import json, os, time, statistics, datetime as dt, urllib.parse, urllib.request, urllib.error

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
UA = {"User-Agent": "dashboard-crypto/1.0"}
ASSETS = ["BTC", "ETH", "SOL"]
COINALYZE_KEY = os.environ.get("COINALYZE_API_KEY", "").strip()
status = {"updated": None, "errors": {}}

def get(url, body=None, timeout=20):
    req = urllib.request.Request(url, headers=UA)
    if body is not None:
        req.data = json.dumps(body).encode(); req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())

def safe(name, fn, default=None):
    try:
        return fn()
    except Exception as e:
        status["errors"][name] = f"{type(e).__name__}: {str(e)[:160]}"
        return default

def okx():
    out = {}
    for a in ASSETS:
        f = get(f"https://www.okx.com/api/v5/public/funding-rate?instId={a}-USDT-SWAP")["data"][0]
        o = get(f"https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId={a}-USDT-SWAP")["data"][0]
        out[a] = {"funding": float(f["fundingRate"]) * 100, "oi_usd": float(o["oiUsd"])}
    return out

def hyperliquid():
    meta, ctxs = get("https://api.hyperliquid.xyz/info", {"type": "metaAndAssetCtxs"})
    names = [u["name"] for u in meta["universe"]]
    out = {}
    for a in ASSETS + ["HYPE"]:
        i = names.index(a)
        c = ctxs[i]
        px = float(c["markPx"])
        out[a] = {"price": px, "funding": float(c["funding"]) * 100,
                  "oi_usd": float(c["openInterest"]) * px}
    return out

def fear_greed():
    d = get("https://api.alternative.me/fng/?limit=1")["data"][0]
    return {"value": int(d["value"]), "label": d["value_classification"]}

def stablecoins():
    d = get("https://stablecoins.llama.fi/stablecoins?includePrices=false")["peggedAssets"]
    total = sum((x.get("circulating") or {}).get("peggedUSD", 0) or 0 for x in d)
    return {"total_usd": total}

_last_cz_call = [0.0]
cz_calls = {}  # appels réussis par endpoint, comptés en symboles (1 symbole = 1 appel)

def cz(path, params):
    # Coinalyze compte un appel par symbole et limite à 40 appels/min :
    # on espace les requêtes proportionnellement au nombre de symboles demandés.
    n = len(params["symbols"].split(",")) if "symbols" in params else 1
    gap = 1.8 * n
    elapsed = time.time() - _last_cz_call[0]
    if elapsed < gap:
        time.sleep(gap - elapsed)
    # La clé part dans un en-tête (jamais dans l'URL, donc jamais dans les journaux)
    url = f"https://api.coinalyze.net/v1{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={**UA, "api_key": COINALYZE_KEY})
    for tentative in range(3):
        _last_cz_call[0] = time.time()
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.loads(r.read().decode())
            cz_calls[path] = cz_calls.get(path, 0) + n
            return data
        except urllib.error.HTTPError as e:
            if e.code != 429 or tentative == 2:
                raise
            time.sleep(float(e.headers.get("Retry-After") or 60))

TOP_EXCHANGES = ["binance", "bybit", "okx", "bitget", "gate", "hyperliquid", "kucoin", "mexc"]

def cz_exchange_codes():
    # Associe le code numérique de chaque plateforme à son nom, et ne garde que les principales
    codes = {}
    for e in cz("/exchanges", {}):
        name = (e.get("name") or "").lower()
        if any(k in name for k in TOP_EXCHANGES):
            codes[str(e.get("code"))] = e.get("name")
    if not codes:
        raise ValueError("aucune plateforme principale trouvée dans /exchanges")
    status["cz_exchanges_kept"] = sorted(codes.values())
    return codes

def cz_perps(asset, codes):
    markets = cz("/future-markets", {})
    if markets and "cz_sample" not in status:
        status["cz_sample"] = markets[0]  # garde un exemple de champs pour vérification
    syms = []
    for m in markets:
        if (m.get("base_asset") or "").upper() != asset:
            continue
        if m.get("is_perpetual") is False:
            continue
        if str(m.get("exchange")) not in codes:
            continue
        if m.get("symbol") and m["symbol"] not in syms:
            syms.append(m["symbol"])
    if not syms:
        raise ValueError(f"aucun perpétuel trouvé pour {asset} (voir cz_sample)")
    return syms

def coinalyze():
    # Chaque symbole coûte un appel API : prudence sur le quota du plan gratuit.
    out = {}
    now = int(time.time())
    codes = cz_exchange_codes()
    for a in ASSETS:
        syms = cz_perps(a, codes)
        oi = liq_long = liq_short = 0.0
        funds = []
        for i in range(0, len(syms), 20):
            s = ",".join(syms[i:i + 20])
            for row in cz("/open-interest", {"symbols": s, "convert_to_usd": "true"}):
                oi += row.get("value") or 0
            time.sleep(2)
            for row in cz("/funding-rate", {"symbols": s}):
                if a == "BTC":  # valeurs brutes par contrat, pour vérifier l'unité
                    status.setdefault("cz_funding_raw_BTC", {})[row.get("symbol")] = row.get("value")
                if row.get("value") is not None:
                    funds.append(row["value"])
            time.sleep(2)
            for row in cz("/liquidation-history", {"symbols": s, "interval": "1hour",
                          "from": now - 86400, "to": now, "convert_to_usd": "true"}):
                hist = row.get("history") or []
                if hist and "cz_liq_sample" not in status:
                    status["cz_liq_sample"] = hist[0]  # exemple réel des champs l / s
                for h in hist:
                    liq_long += h.get("l") or 0
                    liq_short += h.get("s") or 0
            time.sleep(2)
        out[a] = {"markets": len(syms), "oi_usd": oi,
                  # Coinalyze renvoie déjà le funding en % (ex. -0.00362 = -0,00362 %) : pas de ×100.
                  # Médiane plutôt que moyenne, pour ne pas être déformée par les valeurs extrêmes.
                  "funding": statistics.median(funds) if funds else None,
                  "liq_24h_long_usd": liq_long, "liq_24h_short_usd": liq_short}
    status["cz_calls"] = {**cz_calls, "total": sum(cz_calls.values())}
    return out

def load(name, default):
    p = os.path.join(DATA, name)
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return default

def save(name, obj):
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)

def main():
    os.makedirs(DATA, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    status["updated"] = now
    snap = {"time": now, "sources": {}}
    snap["sources"]["okx"] = safe("okx", okx, {})
    snap["sources"]["hyperliquid"] = safe("hyperliquid", hyperliquid, {})
    snap["fear_greed"] = safe("fear_greed", fear_greed)
    snap["stablecoins"] = safe("stablecoins", stablecoins)
    if COINALYZE_KEY:
        snap["sources"]["coinalyze"] = safe("coinalyze", coinalyze, {})
    else:
        status["errors"]["coinalyze"] = "COINALYZE_API_KEY absente (secret GitHub non défini)"
    save("latest.json", snap)
    hist = load("history.json", [])
    hist.append(snap)
    save("history.json", hist[-400:])  # environ 1 an à deux passages par jour
    save("status.json", status)

if __name__ == "__main__":
    main()

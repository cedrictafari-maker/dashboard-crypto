"""Collecteur : interroge les API publiques, ajoute un point à l'historique, écrit data/*.json.
Chaque source est isolée : une panne n'arrête pas les autres. Erreurs listées dans data/status.json."""
import json, os, time, datetime as dt, urllib.request, urllib.error

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
UA = {"User-Agent": "dashboard-crypto/1.0"}
ASSETS = ["BTC", "ETH", "SOL"]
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

def binance():
    out = {}
    for a in ASSETS:
        s = a + "USDT"
        p = get(f"https://fapi.binance.com/fapi/v1/premiumIndex?symbol={s}")
        oi = get(f"https://fapi.binance.com/fapi/v1/openInterest?symbol={s}")
        t = get(f"https://fapi.binance.com/fapi/v1/ticker/24hr?symbol={s}")
        px = float(p["markPrice"])
        out[a] = {"price": px, "change24h": float(t["priceChangePercent"]),
                  "funding": float(p["lastFundingRate"]) * 100,  # en % par 8 h
                  "oi_usd": float(oi["openInterest"]) * px}
    return out

def bybit():
    out = {}
    for a in ASSETS:
        d = get(f"https://api.bybit.com/v5/market/tickers?category=linear&symbol={a}USDT")["result"]["list"][0]
        out[a] = {"funding": float(d["fundingRate"]) * 100, "oi_usd": float(d["openInterestValue"])}
    return out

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
    snap["sources"]["binance"] = safe("binance", binance, {})
    snap["sources"]["bybit"] = safe("bybit", bybit, {})
    snap["sources"]["okx"] = safe("okx", okx, {})
    snap["sources"]["hyperliquid"] = safe("hyperliquid", hyperliquid, {})
    snap["fear_greed"] = safe("fear_greed", fear_greed)
    snap["stablecoins"] = safe("stablecoins", stablecoins)
    save("latest.json", snap)
    hist = load("history.json", [])
    hist.append(snap)
    save("history.json", hist[-400:])  # environ 1 an à deux passages par jour
    save("status.json", status)

if __name__ == "__main__":
    main()

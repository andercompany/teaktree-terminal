# Generates the golden fixture for teaktree's ta helpers, once, offline.
# Usage (outside the app; TA-Lib is NOT an app dependency):
#   python -m venv venv && venv/Scripts/python -m pip install TA-Lib==0.8.4 numpy
#   venv/Scripts/python -I make_talib_golden.py talib-golden.json
import json, random, sys, math
import numpy as np, talib

rng = random.Random(20261214)
N = 300
candles = []
price = 100.0
t = 1_700_000_000 - (1_700_000_000 % 3600)
for i in range(N):
    o = price
    if 150 <= i < 160:          # a flat stretch: zero gains and losses
        c = o
    else:
        c = round(o * (1 + rng.gauss(0.0003, 0.012)), 2)
    h = round(max(o, c) * (1 + abs(rng.gauss(0, 0.004))), 2)
    l = round(min(o, c) * (1 - abs(rng.gauss(0, 0.004))), 2)
    v = round(rng.uniform(10, 500), 3)
    candles.append({"time": t + i * 3600, "open": o, "high": h, "low": l, "close": c, "volume": v})
    price = c

close = np.array([c["close"] for c in candles], dtype=float)

def arr(a):
    return [None if math.isnan(x) else float(x) for x in a]

expected = {
    "sma_14": arr(talib.SMA(close, 14)),
    "sma_50": arr(talib.SMA(close, 50)),
    "ema_14": arr(talib.EMA(close, 14)),
    "ema_2": arr(talib.EMA(close, 2)),
    "rsi_14": arr(talib.RSI(close, 14)),
    "rsi_2": arr(talib.RSI(close, 2)),
}
m, s, h = talib.MACD(close, 12, 26, 9)
expected["macd_12_26_9"] = {"macd": arr(m), "signal": arr(s), "hist": arr(h)}
m, s, h = talib.MACD(close, 5, 13, 4)
expected["macd_5_13_4"] = {"macd": arr(m), "signal": arr(s), "hist": arr(h)}
expected["max_20"] = arr(talib.MAX(close, 20))
expected["min_20"] = arr(talib.MIN(close, 20))
expected["stddev_20"] = arr(talib.STDDEV(close, 20, 1))

# Edge series: a flat run (no gains, no losses) and sub-satoshi prices.
r2 = random.Random(7)
tiny = []
q = 1.2e-8
for i in range(60):
    q = q * (1 + r2.gauss(0, 0.01))
    tiny.append(q)
flat = [5.0] * 20 + [6.0] * 10
edge = {
    "tiny": {"input": tiny, "rsi_14": arr(talib.RSI(np.array(tiny), 14)), "ema_14": arr(talib.EMA(np.array(tiny), 14)), "sma_14": arr(talib.SMA(np.array(tiny), 14))},
    "flat": {"input": flat, "rsi_14": arr(talib.RSI(np.array(flat), 14))},
}

out = {
    "provenance": {
        "library": "TA-Lib (Python wrapper 'TA-Lib' from PyPI, bundled C library)",
        "talib_python_version": talib.__version__,
        "numpy_version": np.__version__,
        "python": sys.version.split()[0],
        "command": "python -m venv venv && venv/Scripts/python -m pip install TA-Lib numpy && venv/Scripts/python -I gen/make_fixture.py fixture.json",
        "candles": "300 synthetic hourly candles, seeded random walk (seed 20261214), closes rounded to 0.01, flat closes at index 150..159",
        "settings": "TA-Lib defaults: compatibility Default (EMA seeded with SMA), unstable period 0 for EMA and RSI",
    },
    "candles": candles,
    "expected": expected,
    "edge": edge,
}
with open(sys.argv[1], "w") as f:
    json.dump(out, f, indent=None, separators=(",", ":"))
print("ok", talib.__version__, len(candles))

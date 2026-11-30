# Shelf-life data sources

`shelf-life.json` lists typical storage windows (days after purchase) and the recommended place to keep about 100 common foods. Each entry names its own source. Research was done on 2026-11-30.

- **Primary source:** USDA FSIS FoodKeeper dataset (`foodkeeper.json`, data version 128), the data behind the FoodSafety.gov FoodKeeper app. fsis.usda.gov and foodsafety.gov could not be reached directly, so the file was read from public GitHub mirrors (lakshita-07/FoodGuard and FlamingLasrSwrd/structr-recipe, both v128). These were cross-checked against AlexD2112/miple, which was built from the 2026-04-16 foodsafety.gov feed and matched. Some after-opening text and tips come from an older full mirror (anhtm/ff-frontend). Its numbers agree with v128 except for some freezer rows, where v128 was used.
- **Not in FoodKeeper:** these values are based on web-search summaries, not direct page fetches. They cover milk, sour cream, feta, fresh mozzarella (opened), tzatziki (opened), cold brew, matcha (opened), and where to keep sweet potatoes and tomatoes. The capers day range is unverified.
- **Conversions:** 1 month = 30 days, 1 week = 7 days, 1 year = 365 days. "Pantry" also means the counter, for produce such as bananas, tomatoes and avocados.

These are typical quality windows, not guarantees. Unopened shelf-stable items use their unopened window; after-opening guidance is shown as text. In the app, a manual freshness choice always wins when it is worse than the estimate.

# NBA Trade Randomizer

İki rastgele NBA takımı seçer (slot makinesi animasyonuyla), aralarında bir takas üretir ve Instagram için 1080x1350 PNG kart verir.

- **Dengeli mod:** iki tarafın değeri birbirine yakın, 5 yıldızlı oyuncu 1 yıldızlıya gitmez.
- **Crazy mod:** değer dengesi gevşer, ama cap kuralları gevşemez.
- Her takas iki takım için de cap, apron, maaş eşleştirme ve kadro limitine uyar (2026-27 rakamları, `js/engine.js` içinde `RULES`).

## Kurulum
1. Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `(root)`.
2. Actions → **Update data** → Run workflow (ilk veriyi çeker, sonra her gün kendi güncellenir).
3. Site: `https://<kullanıcı-adı>.github.io/<repo-adı>/`

## Yapı
- `index.html`, `css/`, `js/app.js` – site
- `js/engine.js` – kural denetimi ve takas üretici
- `js/value.js` – oyuncu değeri formülü (istatistik %65 + maaş %35; istatistik yoksa maaş)
- `scripts/fetch_data.mjs` – ESPN'den veri çeker, `data/league.json` ve `assets/` üretir
- `overrides.json` – oyuncu değerini elle düzeltme
- `tests/engine.test.mjs` – motoru örnek verilerle test eder (`node tests/engine.test.mjs`)

## Bilinen basitleştirmeler
Maaşı ESPN ve Basketball-Reference'ta bulunamayan oyuncular (çoğunlukla two-way ve yeni draft'lar) takas ve payroll dışı bırakılır. Pick, nakit ve trade exception yok. Payroll, kadro maaşları toplamıdır (dead money ve cap hold dahil değil). Yeni imzalanan oyuncuların takas yasağı yalnızca ESPN `tradeRestriction` alanı varsa uygulanır. Değerler tahmindir; yanlış görünen oyuncuyu `overrides.json` ile düzelt.

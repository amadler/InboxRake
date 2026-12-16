# Testy InboxRake

Smoke sprawdza pobranie poczty, przeniesienie do Triage i do Kosza oraz wypisanie z listy.
Testy korzystają z fikcyjnej skrzynki. Nie zmieniają poczty w Gmailu.

- `npm run test:smoke -- --headed` pokazuje przebieg w przeglądarce.
- `npm run test:smoke` uruchamia te same testy bez okna.
- `npm test` uruchamia pełną regresję, w tym przypadki szczególne i zabezpieczenia.

## Pierwsze uruchomienie

W katalogu projektu użyj Node.js 20 lub nowszego i wykonaj poniższe polecenia.

```sh
npm ci
npx playwright install chromium
```

Jeśli masz już Chromium w `/usr/bin/chromium` lub wskazuje na nie `CHROMIUM_PATH`, pomiń drugie polecenie.

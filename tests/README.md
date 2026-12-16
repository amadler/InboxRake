# Testy regresyjne InboxRake

## Cztery ścieżki smoke

[Scenariusze w przeglądarce](ui/smoke.spec.cjs) korzystają z fikcyjnej skrzynki.

- Kosz — wybieram wiadomości u dwóch nadawców, potwierdzam usunięcie i sprawdzam listę po przeładowaniu.
- Triage — zmieniam sposób rozwijania nadawców, odkładam pocztę i odnajduję ją w Triage.
- Subskrypcje — wybieram dwie listy, sprawdzam podgląd i wynik wypisania.
- Synchronizacja — wyświetlam nową pocztę, czyszczę lokalne dane i pobieram pocztę ponownie.

Uruchom `npm run test:smoke`. Dodaj `-- --headed`, żeby obserwować testy, lub `-- --ui`, żeby przejść je krok po kroku.

## Pełna regresja

Uruchom w katalogu głównym projektu na Node.js 20 lub nowszym.

```sh
npm ci
npx playwright install chromium
npm test
```

Instalację przeglądarki można pominąć, gdy istnieje `/usr/bin/chromium` lub zmienna
`CHROMIUM_PATH` wskazuje plik wykonywalny Chromium. W środowisku Codex z zainstalowanymi
zależnościami wystarczy `npm test`.

| Polecenie | Zakres |
| --- | --- |
| `npm run test:server` | Node.js uruchamia główny plik `PorzadekGmail.gs` w osobnym kontekście dla każdego scenariusza. Przeglądarka jest zbędna. |
| `npm run test:ui` | Playwright otwiera panel wygenerowany przez `page_()` w Chromium. Przeglądarka korzysta z prawdziwego IndexedDB i wywołuje funkcje serwera przez lokalny zamiennik `google.script.run`. |
| `npm test` | Oba zestawy po kolei. Błąd testu serwera zatrzymuje wykonanie przed uruchomieniem Chromium. |

## Co sprawdzić przed zmianą kodu

- `changes.test.cjs` sprawdza potwierdzenia, ponowną ocenę wiadomości przed zapisem,
  duplikaty, Triage, częściowy błąd Kosza, blokadę i budżet Gmail API.
- `reads.test.cjs` sprawdza zakresy czasu, foldery, nadawców, załączniki oraz historię zmian.
- `subscriptions.test.cjs` sprawdza wykrywanie list, podgląd, wysyłkę i blokowanie powtórek.
  Do weryfikacji DKIM generuje lokalną parę kluczy RSA i podpisuje fikcyjną wiadomość.
- `ui/dashboard.spec.cjs` sprawdza potwierdzenie i anulowanie operacji, stan po błędzie,
  przeładowanie strony, synchronizację, zgodność klasyfikacji oraz zmianę czasu w Warszawie.

Przed refaktoryzacją i po niej uruchom ten sam zestaw. Gdy świadomie zmieniasz zachowanie,
opisz oczekiwany wynik w teście. Przy naprawie błędu najpierw odtwórz problem w nowym scenariuszu.

Testy działają bez logowania do Google i bez wdrożenia. Usługi Gmail, DNS, HTTP, blokady
i magazyny Apps Script są symulowane w pamięci. Testy nie potwierdzają działania OAuth,
wyszukiwarki Gmail, rzeczywistych limitów ani równoległych operacji Google.
Playwright zapisuje ślad pierwszej powtórki w `test-results/`. Test przechodzący dopiero
po powtórce powoduje niepowodzenie całego zestawu.

# Testy regresyjne InboxRake

[Historyjki i reguły biznesowe](../docs/logika-biznesowa.md) opisują oczekiwane wyniki.
Identyfikator na początku nazwy testu odpowiada jednemu wierszowi w dokumencie.
Przy zmianie reguły aktualizuj przykład i test w tym samym PR. Zachowaj istniejące identyfikatory.

Aby obejrzeć scenariusz, uruchom `npm run test:ui -- --ui` i wpisz np. `OCH-04` w filtrze.
Pojedynczy test serwera uruchomisz poleceniem `node --test --test-name-pattern=OCH-02`.

Uruchom w katalogu głównym projektu na Node.js 20 lub nowszym.

```sh
npm ci
npx playwright install chromium
npm test
```

Instalację przeglądarki można pominąć, gdy istnieje `/usr/bin/chromium` lub zmienna
`CHROMIUM_PATH` wskazuje plik wykonywalny Chromium. W środowisku Codex z zainstalowanymi
zależnościami wystarczy `npm test`.

## Smoke przed zmianą i po niej

```sh
npm run test:smoke
```

Oznaczenie `@smoke` w nazwie wybiera z pełnej regresji po jednym lub więcej przykładów
każdej głównej ścieżki oraz najważniejsze zabezpieczenia. Obejmuje instalację i aktualizację,
wyszukiwanie, historię, załączniki, Kosz, Triage, synchronizację, czyszczenie kopii,
skanowanie list i wypisanie przez HTTPS lub e-mail oraz obsługę ręczną.
[Katalog reguł](../docs/reguly.md) wskazuje pokrycie i pozostałe luki.

- `npm run test:smoke:ui -- --ui` otwiera interaktywny widok Playwright z filtrem smoke.
- `npm run test:smoke:ui -- --headed` pokazuje przebieg w przeglądarce.
- `node --test --test-name-pattern=@smoke` uruchamia tylko część Node.js.
- `npm test` wykonuje całą regresję, w tym smoke. Uruchom ją przed scaleniem.

Nową główną ścieżkę oznacz `@smoke` po identyfikatorze testu. Dodatkowe warianty
graniczne zostaw w pełnej regresji. Aktualizuj katalog i historyjki w tej samej zmianie.

## Pełna regresja

| Polecenie | Zakres |
| --- | --- |
| `npm run test:server` | Node.js sprawdza instalację i aktualizację w katalogu tymczasowym z atrapą clasp oraz uruchamia główny plik `PorzadekGmail.gs` w osobnym kontekście dla każdego scenariusza. Przeglądarka jest zbędna. |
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

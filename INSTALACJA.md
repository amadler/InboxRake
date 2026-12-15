# Porządek w mailach

Panel obsługuje przegląd poczty, Kosz, Triage, wyszukiwanie dużych wiadomości i zarządzanie subskrypcjami. Każdy odbiorca tworzy własne prywatne wdrożenie.

## Windows

1. Rozpakuj paczkę do nowego katalogu. Potrzebujesz Node.js 20 lub nowszego i npm dostępnego w PATH.
2. Włącz Google Apps Script API na koncie, na którym ma działać panel. [Ustawienia Apps Script](https://script.google.com/home/usersettings)
3. Uruchom `Wdroz.cmd`. Jeśli `clasp` poprosi o zalogowanie, wybierz właściwe konto w oknie Google. Instalator wyświetli aktywny adres i poprosi o potwierdzenie przed utworzeniem projektu.
4. Otwórz wyświetlony adres panelu na tym samym koncie i zatwierdź dostęp do Gmaila oraz połączeń HTTPS. Następnie możesz przejść do widoku **Poczta** lub **Subskrypcje**. Wypisanie następuje po zatwierdzeniu wybranych list.

Instalator zapisuje adres w `wdrozenie.json`. Uruchomienie go ponownie w tym samym katalogu wyświetli adres już utworzonego panelu. Jeśli tworzenie projektu przerwie się przed zapisaniem identyfikatora, sprawdź [listę projektów](https://script.google.com/home) przed rozpoczęciem nowej instalacji.

Jeśli `clasp` pokazuje inne konto, anuluj instalację. Możesz wykonać `node node_modules/@google/clasp/build/src/index.js logout` w katalogu instalatora i ponownie uruchomić `Wdroz.cmd`. Wylogowanie dotyczy domyślnej lokalnej sesji `clasp`.

## Instalacja przez edytor Apps Script

1. Utwórz nowy samodzielny projekt w [edytorze Apps Script](https://script.google.com/home).
2. Wklej zawartość `PorzadekGmail.gs` do pliku skryptu.
3. Włącz wyświetlanie manifestu w ustawieniach projektu i zastąp zawartość `appsscript.json` plikiem z paczki. Manifest dodaje usługę Gmail API oraz zakresy potrzebne do obsługi Gmaila i żądań wypisania.
4. Wybierz **Wdróż → Nowe wdrożenie → Aplikacja internetowa**. Ustaw **Wykonuj jako Ja** i dostęp **Tylko ja**. Otwórz adres wdrożenia i zatwierdź uprawnienia.

Zachowaj dostęp **Tylko ja**. Panel wykonuje akcje na poczcie konta, które go wdrożyło. Do przekazania drugiej osobie użyj oryginalnego ZIP-a.

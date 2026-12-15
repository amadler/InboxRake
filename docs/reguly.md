# InboxRake — katalog reguł biznesowych

Stan przed refaktoryzacją. Źródła to [aplikacja](../PorzadekGmail.gs),
[manifest](../appsscript.json), [instalator](../deploy.cjs) i [aktualizator](../aktualizuj.cjs).
Katalog opisuje obserwowane zachowanie. Szczególnie ważne decyzje do potwierdzenia są na końcu.

**Jak czytać tabelę** — środkowa kolumna wskazuje [scenariusze smoke](../tests/README.md).
Ostatnia wymienia dodatkowe przykłady z [pełnej regresji](logika-biznesowa.md) i luki.
Identyfikator potwierdza konkretny przykład. Nie gwarantuje wszystkich wariantów reguły.
Wszystkie integracje Google są symulowane.

## Dostęp i cykl życia panelu

| Obecna reguła | Smoke | Dodatkowe testy i luki |
|---|---|---|
| Panel działa jako osoba wdrażająca z dostępem „Tylko ja”. Wymaga Gmail API v1, modyfikacji poczty i połączeń zewnętrznych. | INS-01, INS-02 | Bez testu rzeczywistych uprawnień Google i ekranów zgody. |
| Pierwsza instalacja sprawdza konto, w razie potrzeby uruchamia logowanie i oczekuje „t” lub „tak”. Przy zapisanym właścicielu sprawdza zgodność przed utworzeniem wdrożenia. | INS-01 | Bez testu odmowy, zmiany konta i logowania. |
| Instalator zapisuje postęp. Niejasny stan projektu lub kilka pasujących wdrożeń wymaga sprawdzenia. Istniejące jedno pasujące wdrożenie można wykorzystać. Zapisany adres po kontroli formatu i zgodności projektu jest wyświetlany bez ponownego tworzenia. | INS-01 | Bez testu wznowienia po awarii i konfliktów. |
| Aktualizator sprawdza identyfikator projektu, URL, prywatność i zakres Gmail. Zachowuje pierwsze kopie plików, dodaje zakres połączeń zewnętrznych i weryfikuje identyfikator zaktualizowanego wdrożenia. | INS-01 | Bez testu rozbieżności identyfikatorów i przywracania kopii. Aktualizator nie porównuje adresu zalogowanego konta z zapisanym właścicielem. |

## Odczyt i przegląd poczty

| Obecna reguła | Smoke | Dodatkowe testy i luki |
|---|---|---|
| Zakres obejmuje dziś, ostatnie 7, 30 (domyślnie) lub 365 dni albo oba końce własnego zakresu. Daty muszą istnieć i być uporządkowane. Granice to północ w Warszawie do początku następnego dnia, bez tej ostatniej chwili. | POC-01, POC-05 | POC-04 sprawdza zmiany czasu. Brakuje błędnych dat w panelu. |
| Poczta obejmuje też archiwum. Pomija Triage, wysłane, szkice, spam i Kosz. Triage sprawdza etykietę bez względu na wielkość liter. Po wyszukaniu następuje kontrola czasu i etykiet w metadanych. | POC-01, TRI-02 | Bez rzeczywistej wyszukiwarki Gmail. |
| Jednostką operacji jest wiadomość. Wątek służy do otwierania Gmaila na ustalonym koncie. Bez wątku panel szuka po Message-ID, w ostateczności po nadawcy i zakresie. | POC-05 | POC-02 obejmuje metadane. Brak testu linków zastępczych. |
| Adres nadawcy jest sprowadzany do małych liter. Przy braku danych panel używa zastępczych nazw i tematu. Historia wymaga poprawnego adresu i dokładnego dopasowania, może wykraczać poza daty. Powrót do okresu usuwa dodatkowe zaznaczenia. | POC-05 | POC-02. Bez testu nieznanego nadawcy i wznawiania historii. |
| Filtr tekstowy przeszukuje nazwę, adres, temat i grupę bez rozróżniania wielkości liter. Panel grupuje po adresie i rodzaju. Kandydaci są pierwsi w grupie nadawcy. Liczniki dotyczą wyników, rozmiar jest szacowany. | POC-05, POC-07 | Brak pełnego sprawdzenia liczników i remisów w sortowaniu. |
| Nadawców można sortować po liczbie, łącznym rozmiarze, największej wiadomości, ostatniej dacie lub nazwie. Wiadomości są od najnowszej albo największej. Opcja jednego otwartego nadawcy jest zapamiętywana w przeglądarce. | POC-06, POC-07 | Bez testu odtworzenia preferencji. |
| Wyszukiwanie załączników wymaga załącznika i rozmiaru całej wiadomości powyżej 1, 5 lub 10 MB. Obejmuje aktywny okres i folder. Włącza sortowanie po największej wiadomości i uzupełnia brakujące metadane. Wyłączenie usuwa filtr. | POC-06 | POC-03. Bez testu dodatkowych stron, zatrzymania i brakujących metadanych. |

### Kolejność klasyfikacji

Pierwsza pasująca reguła wygrywa. Tabela dotyczy klasyfikacji, a o przynależności do widoku Triage decyduje osobno etykieta.

| Priorytet | Warunek | Wynik |
|---|---|---|
| 1 | Gwiazdka lub dopasowanie tematu do polskich lub angielskich wzorców m.in. dostępu, bezpieczeństwa, płatności, umów i aktywacji | Chronione, wymaga dodatkowego potwierdzenia |
| 2 | Etykieta Triage | Odłożone |
| 3 | Render lub Cloudflare, także poddomeny, i rozpoznana informacja o błędzie budowania lub wdrożenia | Kandydat do Kosza |
| 4 | Dokładny adres jobalerts-noreply@linkedin.com | Oferty pracy do przeglądu |
| 5 | Dependabot w temacie | Alerty do przeglądu |
| 6 | Nagłówek List-Unsubscribe | Lista mailingowa do przeglądu |
| 7 | Kategoria Promocje | Promocje do przeglądu |
| 8 | Pozostałe przypadki | Pozostałe do przeglądu |

OCH-01 porównuje wybrane priorytety panelu i serwera. POC-07 oraz OCH-02–04 obejmują
przykłady w smoke. Pełny słownik tematów, LinkedIn i Dependabot wymagają osobnych przypadków.

## Decyzje i zmiany w skrzynce

| Obecna reguła | Smoke | Dodatkowe testy i luki |
|---|---|---|
| Akcja grupy obejmuje zaznaczone w niej pozycje, a gdy ich brak, całą grupę. Pasek zbiorczy obejmuje zaznaczenia z całego załadowanego zbioru. Filtr może ukryć zaznaczoną pozycję. | AKC-06–08 | Bez testu wielu nadawców w jednej operacji. |
| Podgląd pokazuje skutek, liczbę wiadomości i nadawców, szacowany rozmiar, grupy według nadawcy i liczbę chronionych. Anulowanie niczego nie zapisuje. | TRI-02, AKC-07 | Bez testu sum rozmiarów i częściowego zaznaczenia grupy. |
| Chronione grupy nie mają szybkiej akcji. Dla każdej chronionej pozycji serwer wymaga zgody, a dla operacji dokładnego słowa delete albo triage. | OCH-02–04 | Bez testu mieszanej partii zwykłych i chronionych. |
| Serwer przyjmuje wyłącznie Kosz albo Triage i 1–40 poprawnych wpisów. Dla powtórzonego ID bierze ostatni wpis. Ponownie odczytuje nadawcę, grupę i dostępność. Pomija niezgodne i niedostępne pozycje. | AKC-01, AKC-02, AKC-06 | Bez testu sprzecznych duplikatów. |
| Triage tworzy etykietę w razie potrzeby, dodaje ją zbiorczo i usuwa tylko Odebrane. Już odłożone pozycje są pomijane. Wiadomość z Triage można przenieść do Kosza. | TRI-02, AKC-07 | TRI-01. Brak testu Kosza z Triage. |
| Kosz działa pojedynczo, bez trwałego kasowania. Błąd przerywa kolejne zapisy. Udane i niedostępne pozycje znikają z listy lokalnej. Po błędzie panel wymaga odświeżenia. Po zakończeniu grupy próbuje przejść do następnego nadawcy. | AKC-04, AKC-06, OCH-04 | AKC-03. Brak testu pozycji przewijania i błędu między partiami. |

## Pamięć lokalna i synchronizacja

| Obecna reguła | Smoke | Dodatkowe testy i luki |
|---|---|---|
| Panel ustala konto z zapamiętanego adresu lub profilu Gmail. Kopia w IndexedDB jest oddzielna dla konta, zawiera metadane, stan historii i zakresy. Triage nie jest trwale przechowywane w tej kopii. Bez dostępnej pamięci i blokad pozostaje stan karty. | OCH-04, SYN-04 | Bez testu dwóch kont, wielu kart i trybu bez IndexedDB. |
| Synchronizacja pokazuje kopię, scala pokrywające się zakresy i pobiera luki. Zapisuje ukończone strony i kursor. Wygasły kursor zakresu pozwala raz zacząć od początku. Zatrzymanie pozostawia wynik częściowy. | AKC-06 | Brak testów przerwania i wznowienia. |
| Historia łączy dodanie, usunięcie i zmiany etykiet. Ponowny odczyt obejmuje do 25 ID naraz. Zmiany aktualizują też historię nadawcy, Triage i załączniki. Wygaśnięcie historii wymusza odbudowę, ponowne wygaśnięcie podczas pobierania wymaga działania użytkownika. | SYN-03 | SYN-01, SYN-02. Bez pełnego testu odbudowy w panelu. |
| Dla tej samej niepustej listy nowe wyniki czekają na „Pokaż zmiany”. Zmiana okresu czyści zaznaczenia i wyniki załączników. | SYN-03, POC-05 | Bez testu zachowania miejsca po zmianie. |
| Czyszczenie po zgodzie usuwa lokalną kopię wiadomości i resetuje widoki. Wysyła sygnał do pozostałych kart. Pobieranie rusza ręcznie. Preferencja jednego wątku i serwerowe potwierdzenia wypisania pozostają. | SYN-04 | Bez testu innych kart i trwałości potwierdzeń po czyszczeniu. |
| Wspólna blokada użytkownika i budżet 4600 jednostek na 65 sekund mogą odroczyć pracę. Odczyty przy błędach limitu mają do czterech powtórek z rosnącą przerwą. Zapisy ponawiają oczekiwanie wyłącznie po odpowiedzi przed wykonaniem. | AKC-05, AKC-04 | Bez testu realnych limitów i zbiegu żądań. |

## Subskrypcje i wysyłka

| Obecna reguła | Smoke | Dodatkowe testy i luki |
|---|---|---|
| Wejście do Subskrypcji rozpoczyna skanowanie aktualnego okresu, jeśli panel jest wolny. Zmiana okresu resetuje katalog przy ponownym wejściu. Powrót do Poczty zatrzymuje skan po partii. | SUB-07 | Bez testu przełączenia w trakcie pracy. |
| Dodatkowe skany obejmują promocje i resztę poczty z ostatnich 365 dni przed ostatnimi 30 dniami. Jeśli wybrany okres sięga dziś, skan kończy się najpóźniej na jego początku. Starszy ukończony segment jest blokowany, bieżący można odświeżać. Po przerwaniu można wznowić pobieranie. | SUB-09 | Bez testu nakładania zakresów i wygasłego kursora. |
| Skan czyta nagłówki, także w Triage. Wymaga List-Id lub List-Unsubscribe oraz jednego poprawnego nadawcy. Obowiązują wykluczenia folderów jak w Poczcie. Ta sama domena nadawcy i List-Id określają listę. Bez ID klucz zależy od adresu nadawcy i rozpoznanych instrukcji. | SUB-07, SUB-09 | SUB-01. Bez testu różnych domen i rotujących adresów. |
| Katalog liczy unikalne wiadomości, pokazuje najnowszą i wybiera do trzech próbek według preferencji metody i daty. Lista bez metody lub z zapisaną próbą ma zablokowany wybór. Przy kilku różnych instrukcjach jednego nadawcy bez ID panel kieruje do ręcznej obsługi. | SUB-07, SUB-09 | Bez testu wyboru próbek i konfliktu bez ID. |
| Podgląd ponownie odczytuje zaznaczone wiadomości. Wybiera zweryfikowane żądanie HTTPS, następnie e-mail, ostatecznie obsługę ręczną. Pokazuje adres, dla e-maila także temat i treść. Wysyłka zaczyna się po potwierdzeniu i przebiega kolejno. | SUB-03, SUB-05–07 | Bez testu mieszanych metod w jednym oknie. |
| One-click wymaga jednego endpointu HTTPS i deklaracji List-Unsubscribe=One-Click. Limit wiadomości wynosi 1 MiB, zakodowanej treści 1 400 000 znaków. Nadawca, lista i adres z oryginału muszą zgadzać się z podglądem. | SUB-05, SUB-06 | Bez testu wartości granicznych i rozbieżnych nagłówków. |
| Podpis DKIM RSA-SHA256 musi obejmować całą treść, nadawcę, nagłówki wypisania oraz obecny List-Id. Domena podpisu obejmuje nadawcę i host docelowy. Aplikacja sprawdza klucz DNS i wymaga publicznego adresu także tuż przed wysyłką. POST weryfikuje certyfikat, wyklucza przekierowania i akceptuje tylko 2xx. | SUB-05, SUB-06, SUB-08 | Bez testu wszystkich odmian podpisu, odpowiedzi DNS i statusów HTTP. |
| E-mail wymaga jednego rozpoznanego adresu mailto. Dozwolone są wyłącznie pojedyncze pola subject i body z ograniczoną treścią. Domyślny temat to unsubscribe. Wiadomość wychodzi z konta użytkownika. | SUB-02, SUB-03, SUB-07 | Bez pełnej macierzy dopuszczalnych treści. |
| Podgląd i zlecenie są przechowywane do 30 minut. Zlecenie jest jednorazowe. Przed wysyłką aplikacja zapisuje próbę dla listy, a bez ID dla nadawcy. Przyjęcie HTTPS, wysłanie e-maila i wynik niepewny blokują powtórkę. Gdy DNS zawiedzie przed wysyłką, można przygotować nową próbę. | SUB-02–05, SUB-08 | Bez testu trwałości między sesjami Google i błędu HTTP po wysyłce. |

## Decyzje przed refaktoryzacją

1. **Ukryte zaznaczenia.** AKC-08 pokazuje, że po zaznaczeniu Anny i odfiltrowaniu listy do Boba podgląd Kosza nadal obejmuje Annę. Czy zachować ten zakres i osobno pokazać liczbę ukrytych pozycji, czy ograniczyć operację do widocznych?
2. **Niepewny wynik wypisania.** Zapis próby nie ma terminu wygaśnięcia. Czy potrzebna jest ręczna możliwość ponowienia po sprawdzeniu wyniku w Gmailu?
3. **Konto aktualizatora.** Czy przed aktualizacją wymagać tej samej kontroli właściciela, którą wykonuje instalator podczas tworzenia projektu?

Zmiana którejkolwiek z tych zasad wymaga uzgodnienia oczekiwanego wyniku i aktualizacji scenariusza.

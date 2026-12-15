# InboxRake — logika biznesowa

InboxRake pomaga właścicielowi skrzynki przejrzeć pocztę, odłożyć wiadomości na później,
przenieść wybrane pozycje do Kosza i wypisać się z list. Decyzję podejmuje użytkownik.
Kategoria „Do kosza?” to sugestia. Przeniesienie do Kosza nie usuwa wiadomości trwale.

[Pełny katalog reguł i luk w testach](reguly.md) · [Uruchamianie smoke](../tests/README.md)

Poniższe historyjki opisują zachowanie objęte [testami regresyjnymi](../tests/README.md).
Każdy wiersz to przykład. Kod z pierwszej kolumny można wpisać w wyszukiwarce Playwright
lub znaleźć w podlinkowanym pliku testów. Wiersze opisują wybrane przypadki, a nie wszystkie
możliwe kombinacje danych.

## 1. Przeglądam właściwe wiadomości

Jako właściciel skrzynki chcę zawęzić przegląd do konkretnego okresu, nadawcy lub rozmiaru,
żeby podejmować decyzje tylko o interesujących mnie wiadomościach.

Dzień liczymy według czasu warszawskiego. Obie daty wskazane w panelu należą do zakresu.
Poczta i Triage mają osobne widoki. Oba pomijają wiadomości wysłane, szkice, spam i Kosz.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [POC-01](../tests/reads.test.cjs) | Wiadomości leżą na granicach okresu i w różnych folderach | Pobieram kolejną stronę Poczty lub Triage | Widzę właściwy folder od początku okresu do chwili przed początkiem kolejnego dnia. Mogę pobrać następną stronę. |
| [POC-02](../tests/reads.test.cjs) | Ewa pisze z adresów ewa i EWA+news w tej samej domenie | Szukam adresu ewa+news | Dostaję tylko pocztę z tym przyrostkiem. Wielkość liter nie ma znaczenia. Brak tematu widzę jako „(bez tematu)”. |
| [POC-03](../tests/reads.test.cjs) | Wybieram Triage i próg 5 MB | Szukam dużych wiadomości | Aplikacja pyta Gmail o wiadomości z załącznikiem większe niż 5 MB w Triage. Odrzuca nieobsługiwany próg 3 MB. |
| [POC-04](../tests/ui/dashboard.spec.cjs) | W Warszawie zmienia się czas | Wybieram tylko 30 marca lub 26 października 2025 | Zakres obejmuje pełną dobę lokalną, odpowiednio 23 lub 25 godzin. |
| [POC-05](../tests/ui/dashboard.spec.cjs) | Anna pisała w dwóch dniach | Wybieram jeden dzień, filtruję pocztę i rozwijam historię | Widzę link do właściwego wątku Gmail. Mogę wyświetlić obie wiadomości i wrócić do jednej. |
| [POC-06](../tests/ui/dashboard.spec.cjs) | Gmail zwraca jednego z dwóch nadawców dla progu 5 MB | Włączam filtr załączników | Widzę tylko tego nadawcę i sortowanie według rozmiaru wiadomości. Wyłączenie filtra przywraca obu. |
| [POC-07](../tests/ui/dashboard.spec.cjs) | Mam zwykłą wiadomość i alert o błędzie | Sortuję alfabetycznie, otwieram nadawców w trybie pojedynczym i wybieram kandydatów | Drugi panel zamyka pierwszy. W wynikach pozostaje alert. |

## 2. Chronię ważną korespondencję

Jako właściciel skrzynki chcę świadomie zatwierdzić zmianę ważnej wiadomości,
żeby porządkując pocztę zbiorczo, nie przeoczyć faktury lub informacji o bezpieczeństwie.

Ochrona wynika z gwiazdki albo rozpoznanego wzorca w temacie. Ma pierwszeństwo
przed innymi kategoriami. Aplikacja nie rozpoznaje wszystkich ważnych dokumentów.
Dla chronionej pozycji potrzebne są jednocześnie zgoda na jej zmianę i dokładne słowo
właściwe dla operacji.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [OCH-01](../tests/ui/dashboard.spec.cjs) | Wiadomość spełnia kilka kryteriów | Panel i serwer przypisują kategorię | Oba chronią np. fakturę z newslettera i wiadomość z gwiazdką w Triage. Błąd wdrożenia z rozpoznanej domeny może być kandydatem do Kosza. |
| [OCH-02](../tests/changes.test.cjs) | Zaznaczam fakturę i wiadomość z gwiazdką | Przenoszę je do Kosza | Zmiana wymaga zgody dla każdej pozycji i wpisania `delete`. Słowo `triage` nie wystarczy. |
| [OCH-03](../tests/changes.test.cjs) | Zaznaczam te same chronione pozycje | Odkładam je do Triage | Potrzebuję zgody i słowa `triage`. Słowo `delete` nie wystarczy. |
| [OCH-04](../tests/ui/dashboard.spec.cjs) | W oknie potwierdzenia widzę fakturę | Wpisuję błędne słowo, potem `delete` i zatwierdzam | Dopiero właściwe słowo odblokowuje przycisk. Po przeładowaniu faktury nadal nie ma w widoku poczty. |

## 3. Odkładam wiadomości na później

Jako osoba przeglądająca pocztę chcę usunąć wiadomość z Odebranych i móc do niej
wrócić w Triage, zachowując pozostałe etykiety.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [TRI-01](../tests/changes.test.cjs) | Jedna wiadomość ma etykietę „Work” | Dwa razy odkładam częściowo pokrywające się zestawy | Aplikacja tworzy Triage raz, zachowuje „Work”, usuwa etykietę Odebrane i pomija już odłożone pozycje. |
| [TRI-02](../tests/ui/dashboard.spec.cjs) | Wybieram grupę w Poczcie | Najpierw anuluję operację, potem ponownie ją wybieram i zatwierdzam | Anulowanie niczego nie zmienia. Po zatwierdzeniu grupa znika z Poczty i jest dostępna w Triage. |

## 4. Zachowuję kontrolę nad operacją zbiorczą

Jako użytkownik chcę wiedzieć, które wiadomości rzeczywiście zmieniono,
żeby po błędzie nie powtarzać wykonanych już operacji.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [AKC-01](../tests/changes.test.cjs) | Żądanie zawiera nieznaną akcję, błędny identyfikator, pustą listę lub ponad 40 pozycji | Serwer sprawdza partię | Odrzuca ją przed pierwszą zmianą. Limit dotyczy jednej partii. |
| [AKC-02](../tests/changes.test.cjs) | Od zaznaczenia zmieniła się grupa, nadawca lub dostępność części wiadomości | Zatwierdzam Kosz | Serwer ponownie sprawdza aktualny stan, pomija niezgodne pozycje i zmienia powtórzoną pozycję tylko raz. |
| [AKC-03](../tests/changes.test.cjs) | Gmail przyjął pierwszą z trzech wiadomości | Druga próba kończy się błędem | Aplikacja zgłasza pierwszy sukces, zatrzymuje partię i nie próbuje przenieść trzeciej wiadomości. |
| [AKC-04](../tests/ui/dashboard.spec.cjs) | Udało się przenieść jedną z dwóch wiadomości | Panel odbiera błąd drugiej | Widzę wynik „1 z 2” i pozostałą wiadomość. Przed kolejną próbą muszę odświeżyć widok. |
| [AKC-05](../tests/changes.test.cjs) | Trwa inna operacja lub zabrakło budżetu zapytań | Zlecam zmianę | Aplikacja podaje czas oczekiwania. Po odzyskaniu dostępności ponowione żądanie wykonuje zmianę raz. |
| [AKC-06](../tests/ui/dashboard.spec.cjs) | Zwykła grupa ma 41 wiadomości | Potwierdzam Kosz dla całej grupy | Panel wysyła partie 40 i 1, a wynik uwzględnia wszystkie pozycje dokładnie raz. |
| [AKC-07](../tests/ui/dashboard.spec.cjs) | Z dwóch wiadomości zaznaczam jedną | Potwierdzam Triage | Tylko zaznaczona wiadomość zostaje odłożona. Druga pozostaje w Poczcie. |
| [AKC-08](../tests/ui/dashboard.spec.cjs) | Zaznaczam pocztę Anny | Filtruję po Bobie i otwieram zbiorczy Kosz | Podgląd nadal pokazuje Annę. Anulowanie pozostawia pocztę bez zmian. |

## 5. Aktualizuję pocztę bez utraty miejsca w przeglądzie

Jako osoba przeglądająca listę chcę zdecydować, kiedy pokazać pobrane zmiany,
żeby nowe wiadomości nie przesunęły mi właśnie czytanej listy.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [SYN-01](../tests/reads.test.cjs) | Historia zawiera kilka zdarzeń dla tej samej wiadomości | Aplikacja pobiera aktualny stan | Każdy identyfikator występuje raz. Zniknięte pozycje i wiadomości w Koszu trafiają na listę do usunięcia z lokalnego widoku. |
| [SYN-02](../tests/reads.test.cjs) | Gmail nie może zwrócić historii | Aplikacja sprawdza powód | Brak historii sygnalizuje potrzebę odbudowy kopii. Błąd limitu pozostaje błędem i zwalnia blokadę. |
| [SYN-03](../tests/ui/dashboard.spec.cjs) | Widzę pocztę Anny. W Gmailu znika ona i pojawia się poczta Boba | Odświeżam listę | Nadal widzę Annę. Dopiero po kliknięciu „Pokaż zmiany” widzę Boba zamiast Anny. |
| [SYN-04](../tests/ui/dashboard.spec.cjs) | Mam kopię poczty w przeglądarce | Potwierdzam czyszczenie i przeładowuję stronę | Pobieranie pozostaje wstrzymane do kliknięcia „Pobierz dane”. Gmail pozostaje bez zmian. |

## 6. Wypisuję się z listy tylko raz

Jako odbiorca newslettera chcę zobaczyć sposób wypisania przed wysłaniem prośby
i uniknąć ponownych wysyłek, także jeśli nie wiadomo, czy pierwsza próba się udała.

Skanowanie i podgląd nie wysyłają prośby. Aplikacja preferuje zweryfikowane wypisanie
jednym kliknięciem, potem jednoznaczną instrukcję e-mail, a w pozostałych przypadkach
pozostawia działanie użytkownikowi. Przyjęcie prośby przez serwer listy nie gwarantuje
zakończenia subskrypcji.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [SUB-01](../tests/subscriptions.test.cjs) | Dwa wydania mają ten sam identyfikator listy i domenę nadawcy | Skanuję pocztę | Oba dostają wspólny klucz listy. Zwykła poczta i wydanie w Koszu są pomijane. |
| [SUB-02](../tests/subscriptions.test.cjs) | Mam dwa podglądy tej samej listy | Zatwierdzam oba i ponawiam pierwszy | Wychodzi jeden e-mail. Kolejny podgląd informuje o wcześniejszej wysyłce. |
| [SUB-03](../tests/subscriptions.test.cjs) | Lista podaje dwa adresy do wypisania | Otwieram podgląd | Wypisanie wymaga ręcznego działania. Po wygaśnięciu podglądu nie można go użyć. |
| [SUB-04](../tests/subscriptions.test.cjs) | Podczas wysyłki e-maila upływa czas oczekiwania | Zatwierdzam drugi przygotowany podgląd | Wynik pozostaje niepewny. Aplikacja blokuje drugą wysyłkę. |
| [SUB-05](../tests/subscriptions.test.cjs) | Podpis DKIM potwierdza treść i wymagane nagłówki, a adres przechodzi weryfikację | Zatwierdzam wypisanie jednym kliknięciem | Aplikacja wysyła jedno żądanie HTTPS bez podążania za przekierowaniami. |
| [SUB-06](../tests/subscriptions.test.cjs) | Treść zmieniła się po podpisaniu, a lista podaje też właściwy adres e-mail | Otwieram podgląd | Widzę opcję e-mail zamiast wypisania jednym kliknięciem. Nic jeszcze nie wysłano. |
| [SUB-07](../tests/ui/dashboard.spec.cjs) | Katalog zawiera dwa wydania biuletynu | Oglądam odbiorcę, a potem potwierdzam wypisanie | Wychodzi jeden e-mail i ponowne potwierdzenie jest niedostępne. |
| [SUB-08](../tests/subscriptions.test.cjs) | Podgląd przeszedł weryfikację, ale DNS przestał odpowiadać | Potwierdzam wysyłkę | Prośba nie wychodzi. Po przywróceniu DNS mogę przygotować nowy podgląd. |
| [SUB-09](../tests/ui/dashboard.spec.cjs) | Dwie starsze listy nie podają instrukcji wypisania | Skanuję starsze promocje i pozostałą pocztę | Widzę obie listy z linkami do Gmaila bez możliwości automatycznej wysyłki. |

## 7. Zachowuję prywatny dostęp do panelu

Jako właściciel chcę wracać pod ten sam adres po aktualizacji i mieć pewność,
że instalator odrzuci konfigurację publiczną.

| Test | Dane | Gdy | Wtedy |
|---|---|---|---|
| [INS-01](../tests/deployment.test.cjs) | Potwierdzam instalację na fikcyjnym koncie | Ponownie uruchamiam instalator i aktualizuję kod | Instalator zwraca zapisany adres, a aktualizator wskazuje to samo prywatne wdrożenie. |
| [INS-02](../tests/deployment.test.cjs) | Manifest dopuszcza dostęp publiczny | Uruchamiam instalator | Instalacja kończy się przed wywołaniem narzędzia Google. |

## Granice specyfikacji

Przykłady korzystają z fikcyjnej skrzynki. Osobnej weryfikacji wymagają m.in. autoryzacja
Google, rzeczywiste wyniki wyszukiwania Gmail i zachowanie kilku kart działających jednocześnie.

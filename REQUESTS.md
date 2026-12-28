NEW:

- Prawdziwy OCR paragonów (zdjęcie → pozycja kosztowa bez ręcznego przepisywania)
- PSD2 / automatyczna rekoncyliacja bankowa (statusy zapłat z banku, nie tylko CSV)
- Multi-user / auth + RODO (obecnie każdy z URL widzi dane firmy)
- Wysyłka JPK podpisem kwalifikowanym (dla spółek / nie-JDG); plik urzędowy i wysyłka PIT-36L i PIT-36
  (KSeF tokenem i certyfikatem oraz JPK danymi autoryzującymi są już zrobione; PIT-28 za 2026 też)
- Kadry/płace, magazyn, pełne FK — out of scope dla persony 1-fakturowego (celowo nie będzie)

IMPLEMENTED:

- raport ZUS RCA na miesiąc wakacji składkowych (2026-12-28)
  → e-Urząd → ZUS (DRA) → „Przygotuj plik” przy miesiącu wakacji (miesiąc ustawia się w Ustawieniach) daje jeden plik KEDU 5.7
  z DRA i RCA (`ZusKeduBuilder`: `Wakacje`, `RaportRca`, `KodWakacji`).
  → Składki społeczne trafiają do pól „budżet państwa”, do zapłaty zostaje zdrowotna. FP nie jest wykazywany.
  → Gdy zwolnienie nie obejmuje chorobowego, zaznacza się to w panelu: chorobowe trafia wtedy do zwykłego bloku i do zapłaty.
  → Sprawdzone z plikiem za 2026-07 przyjętym przez ZUS: różnią się tylko daty i nazwa programu. Kody 05 74 i 05 94 oraz chorobowe
  sprawdzone tylko schematem i z przykładami ZUS, bez przyjętego pliku.
  → Nie ma: wakacji w kwietniu razem z rocznym rozliczeniem zdrowotnej i raportów za pracowników.

- funkcjonalność rocznej deklaracji PIT (2026-12-28)
  → Podatki → PIT roczny i ulgi: pięć kroków: dane roku, dane spoza Franka, wyliczenie pole po polu, dopłata/nadpłata, plik i złożenie.
  → PIT-28 (28) za 2026 według wzoru i schematu MF (14369, 1-1E), z PIT/O (31) i uzasadnieniem korekty ORD-ZU (3).
  → Odliczane są składki *zapłacone* w roku (wcześniej zakładka brała naliczone, więc rok nie zgadzał się z kwartałami).
  Suma kwartałów może różnić się od roku o 1–2 zł przez zaokrąglenia.
  → Ręcznie wpisuje się najem, zwolnienia, straty, ulgi, darowizny, złe długi, 1,5%, rachunek do zwrotu i adres zamieszkania.
  → Plik niesprawdzony schematem nie zapisze się. Po zapisie jest w Deklaracjach jako „Plik gotowy”; UPO lub numer dopisuje się po złożeniu.
  → Wysyłka PIT-28 z Franka danymi autoryzującymi: okno z podsumowaniem i zgodą, UPO w Deklaracjach, blokada przed 15 lutego
  i przed drugą wysyłką, także gdy połączenie zerwie się w trakcie. Sprawdzone tylko na bramce testowej MF, na zmyślonych danych.
  → Nie ma: pliku PIT-36L i PIT-36, spółek (PIT-28/B), PIT/D, dochodów z zagranicy, złych długów z poprzednich lat.

- import wysłanych deklaracji z iFirma (2026-12-28)
  → Wpisy odczytane z zalogowanej sesji iFirma (tylko odczyt): JPK_V7K, JPK_VAT, VAT-7/VAT-7K,
  ZUS DRA i zeznania roczne: okres, data, status, numer referencyjny, korekty i odrzucenia.
  → `POST /api/wysylki/import` (`ImportWysylek.cs`): `podglad` bez zapisu, statusy wyslana/przyjeta/odrzucona, opcjonalnie UPO i XML.
  Ponowny import nie dubluje wpisów; wysyłek z Franka nie zmienia, a sprzeczne pozycje zwraca jako konflikt.
  → Dołączone pliki z iFirma: wysłane JPK (XML), DRA (KEDU) i poświadczenia przedłożenia ZUS (jako UPO).
  UPO dla JPK, VAT-7 i PIT iFirma nie udostępnia jako pliku XML: podaje numer referencyjny do pobrania UPO na stronie MF.
  → Deklaracje: dopisek „z iFirma”, wybór lat od najstarszej deklaracji. Ręczne oznaczanie pomija okresy już wysłane.
  → Okresy, których nie ma w iFirma, nie są oznaczane jako wysłane.

- stawki i limity na 2027 (2026-12-28)
  → Pełny ZUS od podstawy 6 019,80 zł: społeczne 1 757,17 (z chorobowym 1 904,66) + FP 147,49; preferencyjny 469,85; zdrowotna
  minimalna 432,54 za styczeń i 445,50 od lutego; limit odliczenia na liniowym 15 100; VAT nadal 240 000. Źródła: `FEATURES.md` rozdz. 3a.
  → Kwoty wpisane w Ustawieniach (także bez chorobowego) same przeliczają się na stawki danego roku; rok 2026 się nie zmienia.
  Kwoty wpisane ręcznie i Mały ZUS Plus zostają bez zmian.
  → Nieogłoszone: zdrowotna ryczałtu (GUS, ok. 22.01.2027) i stopa FP (ustawa budżetowa poza Dz.U.). Frank liczy po wartościach z 2026
  i mówi o tym w Podatkach, Terminach, DRA, na Pulpicie i w Ustawieniach.
  → Ustawienia → ZUS: lata z tabeli stawek (2025–2027); „Zastosuj pełny ZUS” nie dokłada chorobowego i nie zmienia progu ryczałtu.
  → TS i C# sprawdza ten sam plik `parzystosc.json` (tabele 2025–2028, 147 przypadków ZUS, PIT liniowy).

- logowanie do KSeF certyfikatem KSeF obok tokenu (2026-12-28)
  → e-Urząd → KSeF → Połączenie z KSeF: wgranie certyfikatu typu „uwierzytelnianie” z kluczem (.crt/.pem/.der + .key albo .p12),
  widać ważność, właściciela i numer seryjny; ostrzeżenie od 30 dni przed końcem.
  → Ważny certyfikat ma pierwszeństwo. Token jest zapasowy: działa, gdy certyfikatu nie ma, wygasł albo jeszcze nie obowiązuje.
  → `KsefCertyfikat.cs`: odczyt plików, kontrola (typ, para kluczy, długość, data), podpis XAdES (RSA-SHA256 / ECDSA-SHA256);
  `KsefClient.ZalogujCertyfikatem` → `POST /auth/xades-signature`. Wysyłka, odbiór, UPO i odświeżanie statusu bez zmian.
  → Osobna tabela `CertyfikatyKsef`, więc zapis ustawień nie może go skasować; jest w każdej kopii (`certyfikatKsef`),
  a import kopii bez certyfikatu zostawia obecny. Hasła Frank nie zapisuje, a klucza nie zwraca w API ani w logach.
  → Nie sprawdzono na prawdziwym certyfikacie w KSeF (testy bez sieci).

- test całej aplikacji + poprawki UI/UX, trwałe przechowywanie tokenów, tylko produkcja, automatyczny backup z importem,
  podgląd wysłanych deklaracji (2026-12-28)
  → *Tokeny*: w bazie na dysku i w każdej kopii; pełny zapis ustawień nie może ich skasować; w UI widać stan i 4 ostatnie znaki.
  → *Produkcja*: usunięte bramki testowe/demo z UI, endpointy mock i dane demo.
  → *Backup*: `data/backups/frank-backup-RRRR-MM-DD_GG-mm-ss_<rodzaj>.json` do 5 min od zmiany i co najmniej raz dziennie;
  Ustawienia → Kopie zapasowe: lista, pobranie, przywrócenie, import z pliku (przed importem robi się kopia).
  → *Deklaracje*: nowa strona z rejestrem JPK_V7, ZUS DRA, zeznania i faktur KSeF: status, termin, nr referencyjny, UPO, XML;
  wcześniejsze wysyłki oznacza się ręcznie („Uzupełnij wysłane”).
  → *UI/UX*: stan zapisu w menu, zbiorcze odhaczanie zaległych płatności, zakres dat odbioru z KSeF, baner o deklaracjach
  na Pulpicie, opis rocznej dopłaty zdrowotnej w tabeli ZUS. Lista naprawionych błędów: `BUGS.md`.

- import danych z iFirma (ustawienia firmy + dokumenty z bieżącego roku) do porównania (2026-11-11)
  → jednorazowy import przez API aplikacji (`PUT /api/settings`, `POST/PUT /api/sales|costs|kontrahenci`),
  dane odczytane z zalogowanej sesji iFirma (bez kluczy API iFirma). Zaimportowano: ustawienia firmy,
  faktury sprzedaży z pozycjami, numerami KSeF i statusem zapłaty,
  faktury kosztowe (netto/VAT z ewidencji zakupów VAT; koszty auta jako pojazd mieszany 50% VAT,
  `vatNaliczonyDowolny` tam, gdzie zaokrąglenie iFirma różni się o 0,01), kontrahenci (unikalne NIP).
  Usunięte rekordy demo (`demo1`, `demo-c1`, `demo-c2`). Dokumenty wewnętrzne DK (wpłaty FP) pominięte — FP liczy Frank.
  Zgodność po poprawkach z 2026-11-12 (`BUGS.md`): VAT-7K, PIT-28 i VAT naliczony za Q1–Q3
  identyczne jak w iFirma (z roczną dopłatą zdrowotnej wpisaną w Ustawieniach → ZUS).

- ikona aplikacji (favicon)
  → `frontend/public/favicon.svg` (gradient indygo→fiolet + białe „F” + zielony akcent, spójne z `.brand-logo`)
  + PNG fallbacki (`favicon-16x16/32x32`, `apple-touch-icon` 180, `android-chrome` 192/512) i `favicon.ico`
  (raster z tej samej geometrii, skrypt bez zależności w temp); `site.webmanifest` + `theme-color`;
  linki w `frontend/index.html` (ścieżki względne `./` — działają w dev, dist i wwwroot Dockera bez zmian backendu).

- dopracowanie aplikacji jako zamiennika iFirmy/wFirmy: sprawdzenie poprawności, brakujące funkcje, lepszy UX/UI (2026-10-06)
  → Batch I w `FEATURES.md`. Poprawki poprawności opisane w `BUGS.md` (m.in. zły mikrorachunek, kurs NBP w święta,
  korekty w KSeF/JPK, zdrowotna od poprzedniego miesiąca). Nowe: dane przelewu przy każdym zobowiązaniu
  (mikrorachunek/NRS + tytuł MF), terminy ze świętami i trybem kwartalnym, prawdziwa faktura korygująca, e-mail do klienta,
  domyślny rachunek/termin płatności, szablony kosztów + kwota brutto, globalny wybór roku. UI: nowy design system,
  sidebar z licznikami, routing w URL, szuflada faktury, zakładki na stronach Podatki/e-Urząd/Koszty/Ustawienia, mobile.

- pobieranie faktur z ksef
  → `KsefOdbior.tsx` + `POST /api/ksef/odbior` (metadane KSeF 2.0: numer, NIP/nazwa sprzedawcy,
  netto/VAT/brutto, waluta); przycisk „Pobierz faktury z KSeF”, statusy nowa/zaksięgowana,
  import jednym klikiem jako koszt, blokada duplikatów po numerze. Token z Aplikacji Podatnika
  (PZ jednorazowo) wystarcza — certyfikat dopiero po 31.12.2026. Środowiska test/demo/prod.
- wypełnianie deklaracji, edycja deklaracji ZUS i VAT/JPK
  → kwoty DRA edytowalne per wiersz (społeczne/zdrowotna/FP, `DeklaracjeZus.tsx`,
  korekty w localStorage `frank-korekta-dra`, badge „korekta” + „Cofnij”); korekty zdrowotnej/FP
  trafiają do eksportu KEDU. JPK budowany z bazy przez backend (podgląd + XSD + wysyłka),
  paragony bez NIP pomijane z raportem.

- wartosci na torcie + eksport CSV kontrahentów
- import wyciągu bankowego (WB) do kosztów
  → `parseBankCsv()` w `Costs.tsx`: format `data;opis;kwota` (mBank/ING/PKO, `;`/`,`), ujemne = wydatki → netto=|kwota|,
  wpływy pomijane, VAT 23% do ręcznej weryfikacji; przycisk `Import CSV / WB` z autowykrywaniem
  (najpierw próba `parseCostsCsv`, fallback `parseBankCsv`); testy w `audit-fixes.test.ts`.
- zdjęcie paragonu/faktury kosztowej
  → `FotoKosztu` w `Costs.tsx`: input `image/*`, downscale do 1200px JPEG 0.8, localStorage `frank-cost-photos`,
  miniatura w podglądzie kosztu + `Pobierz zdjęcie`; brak wysyłki do API (offline-first).
- import kontrahentów z faktur
  → `Contractors.tsx`: `brakujacyZfaktur` (NIP z faktur spoza bazy) + `Importuj z faktur (N)` + banner przy pustej bazie,
  badge `z faktur` w tabeli.
- polskie daty w UI
  → `formatDataPL()` w `format.ts` (ISO → DD.MM.RRRR); użyte w Fakturach, Kosztach, Terminach.
- dostępność i kontrast (lighthouse)
  → meta description, `aria-label` na selectach/filtrach, `min-height` touch-targetów,
  muted AA w obu motywach; kontrast badge poprawiony.
- mikrorachunek i NRS przy zobowiązaniach
  → Pulpit „Ile do zapłaty”: mikrorachunek z NIP przy PIT + NRS przy ZUS;
  Integracje: `Kopiuj` do schowka dla obu, hinty przy braku NIP/NRS.
- walidacja JPK/KSeF przed pobraniem + tabela tortu
  → Integracje blokują `JPK_V7M/FA(3)` bez poprawnego NIP firmy; `PodzialSrodkow`: tabela kwot + udziałów %.
- wyszukiwarka PKD w Ustawieniach
  → pole filtrujące `62.01 / oprogramowanie` nad listą checkboxów.
- pie chart with how much money went to which tax, how much was saved through deducting costs, how much was ZUS, how much was the net profit
  → `frontend/src/components/PodzialSrodkow.tsx` (tort na Pulpicie): Zysk netto / Koszty / ZUS / PIT / VAT do zapłaty (YTD)
  - nota „dzięki kosztom oszczędzasz X PIT” (PIT bez kosztów − PIT, liczony `pitRoczny` z kosztami=0).
- deklaracje ZUS
  → `frontend/src/components/DeklaracjeZus.tsx` (sekcja w Integracje): miesięczne DRA
  (zdrowotna od dochodu + wakacje), status w localStorage, panel **Eksport KEDU 5.6**
  (`GET /api/zus/kedu-propozycja` + `POST /api/zus/kedu`, walidacja XSD ZUS):
  podział na fundusze, podstawy, blok XI; import w Płatniku/ePłatniku, podpis PZ, wysyłka do 20.
- wysyłka KSeF FA(3) i JPK_V7M(3)/V7K(3) bez podpisu kwalifikowanego (Batch H)
  → `POST /api/ksef/wyslij` (FA(3) XML + szyfrowanie + sesja online, nr KSeF + UPO;
  wyślij z faktury i masowo), `GET /api/ksef/podglad` (XSD MF), `POST /api/ksef/sprawdz`;
  `GET /api/jpk/podglad` + `POST /api/jpk/wyslij` danymi autoryzującymi (NIP/PESEL + imię +
  nazwisko + data urodzenia + przychód sprzed 2 lat; JDG; dane niezapisywane) + UPO;
  XSD offline (`XsdWalidator`, schematy MF/ZUS w `backend/Frank.Api/Schemas/`).
  Testy: `IntegrationsTests.cs` (FA3/JPK/KEDU strict XSD) — `dotnet test` 39 zielone.
- kwartalne rozliczanie składek
  → `aggregateQuarter()` w `pit.ts` + tabela „Rozliczenie kwartalne” w Podatki (PIT/VAT szac. per Q1–Q4
  z terminami 20./25. po kwartale); ZUS zostaje miesięczny do 20. (tak stanowi prawo — dopisane w UI);
  tryb kwartalny wybierasz w Ustawieniach (zaliczka PIT, okres VAT → JPK_V7K).
- kalendarz z terminami płatności, deklaracji
  → `Terminy.tsx` przebudowany na kalendarz 2025/2026/2027: generowane terminy PIT 20. / ZUS 20. / VAT 25.
  (weekendy przesunięte na poniedziałek) + zdarzenia roczne (PIT 15II–30IV, DRA roczna 20V, KSeF, e-Doręczenia, PKD);
  odhaczanie opłaconych (localStorage), „najbliższe 3” tylko nieodhaczone.
- porównanie ile wyniosłyby moje podatki i składki przy innej formie opodatkowania
  → `porownajPelneObciazenie()` w `pit.ts` + nowa `Porownywarka`: kolumny PIT / ZUS (rok) / danina / RAZEM,
  ZUS liczony regułami formy (skala 9%, liniowy 4,9%, ryczałt tier z przychodu), badge „najniższe”.
- automatyczne pobieranie wysokości skłądaek/ wartości podatków w danym roku
  → tabela `RATES_2025`/`RATES_2026` + `stawkiNaRok()` (TS) i `Slowniki.Stawki` + `GET /api/slowniki/stawki?rok=` (C#);
  karta „Stawki na rok” w Ustawieniach: pobiera z API z fallbackiem lokalnym i podstawia duży ZUS jednym klikiem.
  Kursy walut już wcześniej same z NBP (`/api/nbp/kurs` + cache).
- wakacje składowe
  → pole `wakacjeSkladkoweMiesiac` (ustawienia + kolumna DB + API): wybrany miesiąc ma zerowe społeczne + FP
  (zdrowotna zostaje, zgodnie z ustawą) — w `zusMiesieczny`, `aggregateMonth`, `TaxAggregator`, DRA i rocznym ZUS
  (11 zamiast 12 mies.). Badge „wakacje” w deklaracjach ZUS. Testy TS + C#.

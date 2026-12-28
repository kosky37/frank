# Integracje — klik po kliku (KSeF, JPK, ZUS, GUS, NBP, e-Doręczenia, e-PIT)

Wszystko działa z aplikacji — bez podpisu kwalifikowanego:
**KSeF certyfikatem KSeF albo tokenem** (Profil Zaufany jednorazowo przy ich pobieraniu),
**JPK danymi autoryzującymi** (NIP/PESEL + imię + nazwisko + data urodzenia + przychód sprzed 2 lat),
**ZUS przez plik KEDU** (ZUS nie ma API do wysyłki — import w Płatniku/ePłatniku).

Sekrety operacyjne wklejasz w aplikacji: certyfikat lub token KSeF w **e-Urząd → KSeF**, klucz GUS i adres
e-Doręczeń w **e-Urząd → Klucze i pomoc**, NRS i kod urzędu w **Ustawieniach**. Zapisują się w bazie na dysku
i w każdej kopii zapasowej. Aplikacja łączy się wyłącznie z bramkami produkcyjnymi.
Z danych autoryzujących JPK zapamiętywane są NIP/PESEL i przychód; reszta pochodzi z danych firmy.
Niczego nie commituj do repo.

## 1. KSeF 2.0 (faktury ustrukturyzowane FA(3))

**Certyfikat KSeF (zalecany, ważny do 2 lat):**
1. Zaloguj się **Profilem Zaufanym** w Aplikacji Podatnika KSeF (`https://ksef.podatki.gov.pl`) w kontekście swojego NIP.
   Po zalogowaniu tokenem nie da się wystąpić o certyfikat.
2. Złóż wniosek o certyfikat typu **„uwierzytelnianie”**. Jeśli ustawiasz hasło klucza, zapamiętaj je. Typ „offline” służy tylko do kodów QR i Frank go odrzuci.
3. Pobierz certyfikat i klucz prywatny. Zachowaj oba pliki i hasło.
4. We Franku: **e-Urząd → KSeF → Połączenie z KSeF** → wybierz oba pliki (albo jeden .p12), wpisz hasło → **„Zapisz certyfikat i sprawdź”**.
5. Frank pokazuje datę ważności i ostrzega 30 dni przed końcem. Nowy certyfikat wgrywasz przyciskiem **„Zmień certyfikat”**.

Ważny certyfikat ma pierwszeństwo przed tokenem. Token zostaje jako zapasowy na czas, gdy certyfikat wygaśnie albo go usuniesz.
Jeśli KSeF odrzuci ważny certyfikat (np. unieważniony), Frank pokaże powód i nie przełączy się sam na token — usuń wtedy certyfikat.
Klucz prywatny leży odszyfrowany w bazie `data/frank.sqlite` i w plikach kopii zapasowych, tak jak token. Chroń te pliki.
Hasła Frank nie zapisuje.

Technicznie: `AuthTokenRequest` z challenge i NIP, podpis XAdES enveloped (RSA-SHA256 albo ECDSA-SHA256 na P-256, SHA-256),
`POST /auth/xades-signature`. Wymagania MF: [podpis XAdES](https://github.com/CIRFMF/ksef-docs/blob/main/auth/podpis-xades.md),
[certyfikaty](https://github.com/CIRFMF/ksef-docs/blob/main/certyfikaty-KSeF.md).
Status logowania (certyfikatem i tokenem) Frank czyta z `GET /auth/rev2/{ref}`. Stary `GET /auth/{ref}` MF wycofuje 15.06.2027.

**Token (jednorazowo, Profilem Zaufanym):**
1. Wejdź na **Aplikację Podatnika**: `https://ksef.podatki.gov.pl` → Aplikacja Podatnika KSeF.
2. Zaloguj się **Profilem Zaufanym** (login.gov.pl / mObywatel) w kontekście swojego NIP.
3. Ustawienia → Uwierzytelnianie/Tokeny → **Generuj token KSeF** (uprawnienia InvoiceWrite + InvoiceRead).
4. Token wklej w aplikacji: **e-Urząd → KSeF → Połączenie z KSeF** i kliknij **„Sprawdź połączenie”**.
5. Wysyłka: Sprzedaż → szczegóły faktury → **„Wyślij do KSeF”** albo **e-Urząd → KSeF** (cały miesiąc).
   Backend buduje prawdziwy **FA(3) XML** (XSD MF), szyfruje (AES-256-CBC + RSA-OAEP) i wysyła
   sesją online; numer KSeF zapisuje się na fakturze. **„Podgląd FA(3) XML”** pobiera XML bez wysyłki.
6. Odbiór zakupów: e-Urząd → KSeF → zakres dat → **„Pobierz faktury z KSeF”** (metadane: numer, NIP/nazwa sprzedawcy,
   netto/VAT/brutto) → **„Zaksięguj koszt”**. Stawkę VAT zweryfikuj z treścią faktury w Aplikacji Podatnika.

Uwagi: faktura wysłana do KSeF jest **wiążąca** — ponowna wysyłka tej samej faktury jest zablokowana.
Token ma zamrożone uprawnienia (zmiana = nowy token).
**Tokeny po 31.12.2026 (stan na 28.12.2026):** obowiązuje § 13 ust. 1 pkt 1 rozporządzenia z 12.12.2025 (Dz.U. 2025 poz. 1815),
który pozwala logować się tokenem do 31.12.2026. MF zapowiada na [swojej stronie](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/certyfikaty-ksef/),
że tokeny zostaną bezterminowo po zmianie rozporządzenia, a nowe tokeny (`/tokens/rev2`, z datą ważności) mają ruszyć na produkcji 1.01.2027.
W Dzienniku Ustaw (sprawdzone do poz. 1769 z 22.12.2026) tej zmiany nie ma. Certyfikat działa niezależnie od niej.
Faktury korygujące/zaliczkowe/proformy wysyłaj ręcznie w Aplikacji Podatnika (osobny błąd backendu).

## 2. JPK_V7M(3) / JPK_V7K(3) (VAT, od 01.02.2026)

1. Uzupełnij w Ustawieniach: NIP, nazwę, adres, **e-mail**, **kod urzędu skarbowego** (4 cyfry).
2. e-Urząd → **JPK_V7 (VAT)** → wybierz miesiąc. Wariant V7M/V7K wynika z Ustawień. **V7K wysyła się co miesiąc**:
   za 1. i 2. miesiąc kwartału sama ewidencja, za 3. ewidencja tego miesiąca + deklaracja za cały kwartał.
3. **„Pobierz i zwaliduj XML”** — pobiera XML budowany z bazy + wynik walidacji urzędowym schematem MF.
4. Wysyłka **danymi autoryzującymi** (bez kwalifikowanego, tylko JDG/osoby fizyczne):
   imię + nazwisko + data urodzenia + NIP albo PESEL + **przychód z zeznania sprzed 2 lat**
   (w 2026 → przychód za 2024; 0, gdy brak). Gdzie znaleźć kwotę: e-Urząd → Deklaracje → Historia deklaracji → PIT za 2024.
5. **„Wyślij do MF”**. Numer referencyjny, status i UPO zapisują się w zakładce **Deklaracje** i odświeżają same.
   Druga wysyłka „złożenia” za ten sam okres jest zablokowana — zmianę wyślij jako korektę.
6. Cel złożenia: 1 = złożenie, 2 = korekta. Termin: do 25. dnia następnego miesiąca.
   Nadwyżka domyślnie przechodzi na następny okres (P_62), bez wniosku o zwrot.

## 3. ZUS DRA → KEDU 5.7 (Płatnik / eZUS)

ZUS **nie udostępnia API** do składania DRA — jedyna droga to plik KEDU:
1. Załóż konto na **PUE/eZUS** (zus.pl), pobierz swój **NRS** (indywidualny rachunek do przelewów).
2. Wklej NRS + **kod tytułu**: `05 40` start / `05 70` preferencyjny / `05 90` Mały ZUS Plus / `05 10` duży (sam za siebie).
3. e-Urząd → **ZUS (DRA)** → przy miesiącu **„Przygotuj plik”**.
   Aplikacja proponuje podział na fundusze (emerytalne/rentowe/chorobowe/wypadkowe), podstawy, blok XI i za kwiecień blok XII —
   sprawdź, popraw, **„Pobierz KEDU”** (walidacja urzędowym XSD ZUS 5.7).
   W miesiącu wakacji składkowych plik zawiera też raport RCA, więc podaj imię, nazwisko i PESEL.
4. Import: **Płatnik** → Dokumenty wprowadzone → Importuj dokumenty, albo **ePłatnik** (do 100 ubezpieczonych)
   → Dokumenty ubezpieczeniowe → Import KEDU. Sprawdź kwoty, podpisz **Profilem Zaufanym** (bezpłatnie) i wyślij.
5. Po wysłaniu w Płatniku oznacz deklarację jako wysłaną w zakładce **Deklaracje** (ZUS nie zwraca statusu).
6. Termin: do 20. dnia miesiąca, jednym przelewem na NRS. Mały ZUS Plus: podstawę od dochodu uzupełnij ręcznie.

## 4. GUS BIR, VIES, NBP, mikrorachunek

- **GUS BIR**: klucz z **api.stat.gov.pl** → wklej w e-Urząd → Klucze i pomoc.
  Wyszukiwanie: `GET /api/rejestry/gus?nip=` (NIP 10 cyfr albo REGON 9/14) — logowanie SOAP + `DaneSzukajPodmioty`.
- **VIES** (kontrahenci UE, WDT/WNT): `GET /api/rejestry/vies?kraj=DE&nip=…` — sprawdź przed 0%.
  WDT wymaga też VAT-UE (zgłoś przed pierwszą transakcją) i dowodu wywozu; usługi B2C do UE idą przez OSS.
- **NBP**: bez klucza — kursy pobierają się same (`/api/nbp/kurs?waluta=EUR&data=...`), fallback EUR 4.32 / USD 4.05.
- **Mikrorachunek**: liczony z NIP (`/api/mikrorachunek?nip=…`); przed pierwszym przelewem
  **zweryfikuj w generatorze MF** — aplikacja liczy lokalnie (mod 97).

## 5. e-Doręczenia + zeznanie roczne

- **e-Doręczenia**: skrzynka na **edoreczenia.gov.pl**, adres `ADE:PL-…` → wklej w Integracjach.
  Obowiązek dla CEIDG od **1.10.2026**. Status (adres ustawiony/brak) widać w Integracjach.
- **Zeznanie roczne**: składasz w e-Urzędzie Skarbowym (Twój e-PIT) **15 II – 30 IV** następnego roku. Zeznanie przedsiębiorcy
  trzeba wysłać samemu, nie zatwierdza się po terminie. Kwoty bierzesz z Podatki → PIT roczny i ulgi.
- **PIT-28 za 2026**: wzór 28 ([MF](https://www.gov.pl/web/finanse/pit-28)), schemat
  [14369, wersja 1-1E](http://crd.gov.pl/wzor/2026/09/14/14369/schemat.xsd). Frank buduje XML, sprawdza go schematem i zapisuje w Deklaracjach.
- **Co odliczasz**: składki społeczne i 50% zdrowotnej *zapłacone* w roku (art. 11 ust. 1 i 1a ustawy o ryczałcie), proporcjonalnie
  do przychodów z każdej stawki (art. 11 ust. 3).
- **PIT-36L / PIT-36**: tylko wyliczenie. Schematy MF za 2026: [PIT-36L(21)](http://crd.gov.pl/wzor/2026/09/17/14379/),
  [PIT-36(32)](http://crd.gov.pl/wzor/2026/10/13/14405/); plik wymagałby jeszcze załącznika PIT/B(23).
- **Wysyłka PIT-28 z Franka**: Podatki → PIT roczny i ulgi → krok 5 „Wyślij do urzędu”, od 15 II. Bramka e-Deklaracje
  (SOAP `sendUnsignDocument`, potem `requestUPO`) przyjmuje dane autoryzujące zamiast podpisu: NIP, imię, nazwisko i data urodzenia
  idą z zeznania, podajesz tylko przychód z zeznania złożonego dwa lata przed rokiem wysyłki (w 2027: za 2025).
- **Zerwane połączenie**: Frank zapisuje wpis przed wysłaniem i blokuje drugą wysyłkę. Sprawdź e-Urząd Skarbowy; jeśli zeznania tam nie ma,
  usuń wpis w Deklaracjach i wyślij ponownie.
- **Bramka testowa**: `FRANK_EDEKLARACJE=test` (bez blokady daty, wpisy z dopiskiem BRAMKA TESTOWA). Tylko zmyślone dane i osobny `FRANK_DATA_DIR`.
- **Sprawdzone na bramce testowej**: próba 2026-12-28 na bramce
  testowej (`test-bramka.edeklaracje.gov.pl`), zmyślone dane: PIT-28 (28) z NIP i z PESEL przyjęty, status 200 i UPO. Zepsuty plik
  i nieznany wzór dostały 401. Z ekranu Franka przeszło też złożenie i korekta z PIT/O oraz ORD-ZU. Bramka testowa przyjęła zmyśloną osobę, więc nie potwierdza kontroli kwoty przychodu ani terminów na produkcji.
- **UPO z bramki**: korzeń to `ds:Signature`, element `Potwierdzenie` (wersja 6-0) jest w środku.
- **Niepotwierdzone w źródle MF**: symbol okresu `26R` w tytule przelewu rocznego. MF pisze, że przy podanym formularzu, okresie
  i kwocie tytuł może być pusty.

## 6. JPK roczne (KPiR/EWP/ST)

- **JPK_PKPIR / JPK_EWP / JPK_ST**: budowane lokalnie z dokumentów i rejestru środków trwałych
  (przyciski w Integracjach). Trzymaj miesięcznie — pierwsza wysyłka w **2027 za 2026**.
  JDG na KPiR/EWP nie prowadzi ksiąg rachunkowych, więc JPK_KR_PD nie dotyczy.

## Co i gdzie wysyłasz

| Obszar | Jak | Potwierdzenie |
|---|---|---|
| KSeF | FA(3) z aplikacji, certyfikatem albo tokenem | nr KSeF + UPO w zakładce Deklaracje |
| JPK_V7M/V7K | z aplikacji, danymi autoryzującymi (JDG), do 25. | UPO w zakładce Deklaracje |
| ZUS DRA | plik KEDU → Płatnik/ePłatnik, podpis PZ, do 20. | oznaczasz ręcznie w Deklaracjach |
| PIT roczny | PIT-28 z aplikacji, danymi autoryzującymi, 15 II – 30 IV, albo samodzielnie w e-Urzędzie Skarbowym | UPO w zakładce Deklaracje; przy samodzielnym złożeniu dopisujesz je ręcznie |
| e-Doręczenia | skrzynka ADE obowiązkowa od 1.10.2026 | — |

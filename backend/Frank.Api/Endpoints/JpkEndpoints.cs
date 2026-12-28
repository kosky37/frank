using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Frank.Api.Tax;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

// Prawdziwa wysyłka JPK_V7M(3)/V7K(3) do bramki e-Dokumenty MF.
// Uwierzytelnienie danymi autoryzującymi (NIP/PESEL + imię + nazwisko +
// data urodzenia + przychód sprzed 2 lat) — bez podpisu kwalifikowanego.
// Tylko osoby fizyczne (JDG).
public static class JpkEndpoints
{
    public sealed record WyslijReq(
        string? Miesiac = null, bool Kwartalnie = false,
        int CelZlozenia = 1,
        decimal NadwyzkaPoprzednia = 0,
        bool OsobaFizyczna = true,
        string? Imie = null, string? Nazwisko = null, string? DataUrodzenia = null,
        string? Telefon = null, string? KodUrzedu = null,
        string? NipLubPesel = null, decimal KwotaPrzychodu = 0,
        string ZwrotTryb = "P_540");

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/jpk");

        g.MapGet("/podglad", async (string? miesiac, bool? kwartalnie, decimal? nadwyzka, AppDbContext db) =>
        {
            try
            {
                // Podgląd ma się dać pobrać bez kompletu danych: brakujące pola
                // zastępujemy jawnymi placeholderami, a listę braków zwracamy w `braki`
                // (frontend pokazuje checklistę z linkiem do Ustawień).
                // Twarda walidacja zostaje dopiero przy wysyłce (prawdziwa deklaracja do MF).
                var u0 = await db.Settings.FindAsync(1);
                var imie0 = string.IsNullOrWhiteSpace(u0?.WlascicielImie) ? "IMIE" : u0!.WlascicielImie!.Trim();
                var nazw0 = string.IsNullOrWhiteSpace(u0?.WlascicielNazwisko) ? "NAZWISKO" : u0!.WlascicielNazwisko!.Trim();
                var dob0 = DateOnly.TryParse(u0?.WlascicielDataUrodzenia, out _) ? u0!.WlascicielDataUrodzenia! : "1900-01-01";
                var kw = kwartalnie ?? false;
                var (xml, formCode, schemaVer, pominiete, braki, kwota) = await ZbudujZDb(miesiac, kw, db,
                    new OsobaDane(true, imie0, nazw0, dob0, null,
                        string.IsNullOrWhiteSpace(u0?.KodUrzedu) ? "0000" : u0.KodUrzedu, 1, "P_540", nadwyzka ?? 0),
                    lagodny: true);
                var wal = JpkV7Builder.Waliduj(xml, kw, SchemasDir());
                return Results.Ok(new
                {
                    formCode,
                    schemaVersion = schemaVer,
                    xml,
                    walidacja = new { ok = wal.Ok, bledy = wal.Bledy, pominieta = wal.Pominieta },
                    pominiete,
                    braki,
                    kwota,
                    uwaga = braki.Count == 0
                        ? "Podgląd z danymi z Ustawień — komplet do wysyłki."
                        : "Podgląd roboczy: część pól to placeholdery — uzupełnij braki przed wysyłką.",
                });
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
        });

        g.MapPost("/wyslij", async (WyslijReq req, AppDbContext db, JpkGateway gateway, CancellationToken ct) =>
        {
            if (req.CelZlozenia is not (1 or 2))
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Cel złożenia: 1 (złożenie) albo 2 (korekta)." });
            var formularz = req.Kwartalnie ? "JPK_V7K" : "JPK_V7M";
            var wczesniejsze = await db.Wysylki.AsNoTracking()
                .Where(w => w.Typ == "jpk" && w.Okres == req.Miesiac && (w.Status == "przyjeta" || w.Status == "wyslana"))
                .ToListAsync(ct);
            if (req.CelZlozenia == 1 && wczesniejsze.Count > 0)
                return Results.Json(new { code = "JUZ_WYSLANA", message = "JPK za ten okres jest już wysłany. Jeśli chcesz go poprawić, wybierz cel „Korekta”." }, statusCode: 409);
            // Dane z formularza wysyłki wygrywają; puste pola uzupełniamy danymi
            // właściciela z Ustawień (żeby nie przepisywać przy każdej wysyłce).
            var uSet = await db.Settings.FindAsync(1);
            var imie = string.IsNullOrWhiteSpace(req.Imie) ? uSet?.WlascicielImie : req.Imie;
            var nazwisko = string.IsNullOrWhiteSpace(req.Nazwisko) ? uSet?.WlascicielNazwisko : req.Nazwisko;
            var dob = string.IsNullOrWhiteSpace(req.DataUrodzenia) ? uSet?.WlascicielDataUrodzenia : req.DataUrodzenia;
            var kodUrzedu = string.IsNullOrWhiteSpace(req.KodUrzedu) ? uSet?.KodUrzedu : req.KodUrzedu;
            var telefon = string.IsNullOrWhiteSpace(req.Telefon) ? uSet?.FirmaTelefon : req.Telefon;
            JpkGateway.DaneAutoryzujace auth;
            try
            {
                auth = new JpkGateway.DaneAutoryzujace(
                    req.NipLubPesel ?? "", imie ?? "", nazwisko ?? "",
                    dob ?? "", req.KwotaPrzychodu);
                // walidacja kształtu AuthData przed wysyłką
                _ = JpkGateway.ZbudujAuthData(auth);
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            string xml, formCode, schemaVer; List<string> pominiete; decimal? kwota;
            try
            {
                (xml, formCode, schemaVer, pominiete, _, kwota) = await ZbudujZDb(req.Miesiac, req.Kwartalnie, db,
                    new OsobaDane(req.OsobaFizyczna, imie, nazwisko, dob,
                        telefon, kodUrzedu, req.CelZlozenia, req.ZwrotTryb, req.NadwyzkaPoprzednia));
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            var wal = JpkV7Builder.Waliduj(xml, req.Kwartalnie, SchemasDir());
            if (!wal.Ok && !wal.Pominieta)
                return Results.BadRequest(new { code = "XSD", message = "JPK niezgodny ze schematem MF.", bledy = wal.Bledy });
            var wpis = new Wysylka
            {
                Typ = "jpk", Formularz = formularz, Okres = req.Miesiac!, CelZlozenia = req.CelZlozenia,
                Kwota = kwota, Xml = xml, Opis = "Dokument przekazany do MF — trwa przetwarzanie.",
            };
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromMinutes(6));
                var wynik = await gateway.Wyslij("prod", xml, formCode, schemaVer, auth, async referencja =>
                {
                    wpis.NumerReferencyjny = referencja;
                    wpis.DataWyslania = WysylkiEndpoints.Teraz();
                    db.Wysylki.Add(wpis);
                    await db.SaveChangesAsync(CancellationToken.None);
                }, timeout.Token);
                WysylkiEndpoints.Zastosuj(wpis, wynik.KodStatusu, wynik.Opis, wynik.Upo);
                await db.SaveChangesAsync(CancellationToken.None);
                return Results.Ok(new
                {
                    id = wpis.Id,
                    referenceNumber = wynik.ReferenceNumber,
                    kod = wynik.KodStatusu,
                    opis = wynik.Opis,
                    status = wpis.Status,
                    upo = wynik.Upo,
                    pominiete,
                });
            }
            catch (Exception e) when (e is JpkException or HttpRequestException)
            {
                return Results.Json(new { code = "JPK_BLAD", message = e.Message }, statusCode: 502);
            }
            catch (OperationCanceledException)
            {
                return Results.Json(new { code = "TIMEOUT", message = "Bramka MF nie odpowiedziała na czas — JPK nie został przekazany. Spróbuj ponownie." }, statusCode: 504);
            }
        });
    }

    private sealed record OsobaDane(bool OsobaFizyczna, string? Imie, string? Nazwisko,
        string? DataUrodzenia, string? Telefon, string? KodUrzedu, int Cel, string ZwrotTryb, decimal Nadwyzka = 0);

    private static string SchemasDir() =>
        Path.Combine(AppContext.BaseDirectory, "Schemas") is var a && Directory.Exists(a)
            ? a : Path.Combine(Directory.GetCurrentDirectory(), "Schemas");

    private static async Task<(string Xml, string FormCode, string SchemaVer, List<string> Pominiete, List<string> Braki, decimal? Kwota)> ZbudujZDb(
        string? miesiac, bool kwartalnie, AppDbContext db, OsobaDane? osoba, bool lagodny = false)
    {
        var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
        var sales = await db.SalesInvoices.ToListAsync();
        var costs = await db.CostInvoices.ToListAsync();
        bool wOkresie(string data, List<string> msc) => data.Length >= 7 && msc.Contains(data[..7]);

        if (!System.Text.RegularExpressions.Regex.IsMatch(miesiac ?? "", @"^\d{4}-(0[1-9]|1[0-2])$"))
            throw new ArgumentException("Miesiąc RRRR-MM.");
        var numerMiesiaca = int.Parse(miesiac![5..7]);
        var konczyKwartal = kwartalnie && numerMiesiaca % 3 == 0;
        var miesiace = konczyKwartal
            ? Enumerable.Range(numerMiesiaca - 2, 3).Select(m => $"{miesiac[..4]}-{m:D2}").ToList()
            : [miesiac];

        var sprz = sales.Where(s => wOkresie(s.DataSprzedazy, miesiace)
                && !string.Equals(s.Status, "robocza", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(s.Rodzaj, "proforma", StringComparison.OrdinalIgnoreCase)).ToList();
        // Paragon bez NIP nie trafia do ewidencji zakupu (JPK wymaga NrDostawcy);
        // VAT z niego i tak jest nieodliczalny bez NIP. Raportujemy jako pominięte.
        var pominiete = new List<string>();
        var zakupOk = new List<CostInvoice>();
        foreach (var c in costs.Where(c => wOkresie(c.DataKsiegowania, miesiace)))
        {
            if (new string([.. (c.NipWystawcy ?? "").Where(char.IsDigit)]).Length != 10)
                { if (c.DataKsiegowania[..7] == miesiac) pominiete.Add($"{c.Numer} (brak NIP dostawcy — paragon bez NIP poza JPK)"); }
            else
                zakupOk.Add(c);
        }

        JpkV7Builder.WierszS WierszSprzedazy(SalesInvoice s)
        {
            decimal k10 = 0, k11 = 0, k13 = 0, k15 = 0, k16 = 0, k17 = 0, k18 = 0, k19 = 0, k20 = 0, k31 = 0;
            var kurs = VatCalc.Kurs(s);
            foreach (var p in DtoMapper.ReadItems(s.PozycjeJson))
            {
                var netto = VatCalc.LineNettoPln(p, kurs);
                var st = DtoMapper.CanonicalVatRate(p.StawkaVat);
                var vat = VatCalc.VatForNetto(netto, st);
                switch (st)
                {
                    case "0.23": k19 += netto; k20 += vat; break;
                    case "0.08": k17 += netto; k18 += vat; break;
                    case "0.05": k15 += netto; k16 += vat; break;
                    case "0": k13 += netto; break;
                    case "zw": k10 += netto; break;
                    case "np": k11 += netto; break;
                    case "oo": k31 += netto; break;
                    default: throw new ArgumentException($"Faktura {s.Numer}: nieobsługiwana stawka {st} w JPK.");
                }
            }
            return new JpkV7Builder.WierszS(
                s.KontrahentNip ?? "", s.KontrahentNazwa ?? "", s.Numer,
                s.DataWystawienia, string.IsNullOrWhiteSpace(s.DataSprzedazy) ? null : s.DataSprzedazy,
                string.IsNullOrWhiteSpace(s.KsefId) ? null : s.KsefId,
                k10, k11, k13, k15, k16, k17, k18, k19, k20, 0, 0, k31);
        }

        JpkV7Builder.WierszZ WierszZakupu(CostInvoice c) => new(
            c.NipWystawcy ?? "", c.Wystawca ?? "", c.Numer, c.DataZakupu,
            // Kolumna KsefId (odbiór KSeF) wygrywa; fallback: numer w opisie
            // ("Import z KSeF (nr)") dla wpisów sprzed tej kolumny.
            string.IsNullOrWhiteSpace(c.KsefId) ? WytnijKsef(c.Opis) : c.KsefId,
            c.Netto, VatCalc.DeductibleVat(c, u.Vatowiec));

        var wierszeS = sprz.Where(s => wOkresie(s.DataSprzedazy, [miesiac])).Select(WierszSprzedazy).ToList();
        var wierszeZ = zakupOk.Where(c => wOkresie(c.DataKsiegowania, [miesiac])).Select(WierszZakupu).ToList();

        var email = (u.FirmaEmail ?? "").Trim();
        var braki = new List<string>();
        if (string.IsNullOrEmpty(email))
        {
            if (!lagodny) throw new ArgumentException("Uzupełnij e-mail firmy w Ustawieniach (wymagany w JPK).");
            email = "brak@przyklad.pl";
            braki.Add("e-mail firmy (Ustawienia → Firma i faktury)");
        }
        var kodUrzedu = (osoba?.KodUrzedu ?? u.KodUrzedu ?? "").Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(kodUrzedu, @"^\d{4}$"))
        {
            if (!lagodny) throw new ArgumentException("Kod urzędu skarbowego: 4 cyfry (Ustawienia albo formularz wysyłki).");
            kodUrzedu = "0000";
            braki.Add("kod urzędu skarbowego (Ustawienia → Firma i faktury → Urzędy albo wyszukiwarka)");
        }
        var nip = new string([.. (u.FirmaNip ?? "").Where(char.IsDigit)]);
        if (nip.Length != 10)
        {
            if (!lagodny) throw new ArgumentException("Uzupełnij poprawny NIP firmy w Ustawieniach (10 cyfr).");
            nip = "0000000000";
            braki.Add("NIP firmy (Ustawienia → Firma i faktury)");
        }
        if (osoba is { Imie: var im } && string.IsNullOrWhiteSpace(im)) braki.Add("imię właściciela (Ustawienia → Firma i faktury → Dane właściciela)");
        if (osoba is { Nazwisko: var nw } && string.IsNullOrWhiteSpace(nw)) braki.Add("nazwisko właściciela (Ustawienia → Firma i faktury → Dane właściciela)");
        if (osoba is { DataUrodzenia: var du } && !DateOnly.TryParse(du, out _)) braki.Add("data urodzenia właściciela (Ustawienia → Firma i faktury → Dane właściciela)");
        var of = osoba?.OsobaFizyczna ?? true;
        var podmiot = new JpkV7Builder.Podmiot(
            nip, u.FirmaNazwa ?? "", email, of,
            string.IsNullOrWhiteSpace(osoba?.Imie) ? "IMIE" : osoba!.Imie,
            string.IsNullOrWhiteSpace(osoba?.Nazwisko) ? "NAZWISKO" : osoba!.Nazwisko,
            DateOnly.TryParse(osoba?.DataUrodzenia, out _) ? osoba!.DataUrodzenia : "1900-01-01",
            string.IsNullOrWhiteSpace(osoba?.Telefon) ? u.FirmaTelefon : osoba!.Telefon,
            kodUrzedu);
        var op = new JpkV7Builder.Opcje(osoba?.Cel ?? 1, Math.Max(0, osoba?.Nadwyzka ?? 0), 0,
            osoba?.ZwrotTryb is "P_55" or "P_56" or "P_560" or "P_58" ? osoba.ZwrotTryb : "P_540");

        if (!kwartalnie)
            return (JpkV7Builder.ZbudujV7M(miesiac[..4], miesiac[5..7], wierszeS, wierszeZ, podmiot, op),
                "JPK_V7M (3)", "1-0E", pominiete, braki, JpkV7Builder.KwotaDoZaplaty(wierszeS, wierszeZ, op));
        (List<JpkV7Builder.WierszS> S, List<JpkV7Builder.WierszZ> Z)? kwartal = konczyKwartal
            ? (sprz.Select(WierszSprzedazy).ToList(), zakupOk.Select(WierszZakupu).ToList())
            : null;
        return (JpkV7Builder.ZbudujV7K(miesiac[..4], numerMiesiaca, wierszeS, wierszeZ, podmiot, kwartal, op),
            "JPK_V7K (3)", "1-0E", pominiete, braki,
            kwartal is { } q ? JpkV7Builder.KwotaDoZaplaty(q.S, q.Z, op) : null);
    }

    public static string? WytnijKsef(string opis)
    {
        var m = System.Text.RegularExpressions.Regex.Match(opis ?? "", @"KSeF\s*\(([^)]+)\)");
        return m.Success ? m.Groups[1].Value : null;
    }
}

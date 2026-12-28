using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

public static class KsefEndpoints
{
    public sealed record WyslijReq(string IdFaktury);
    public sealed record OdbiorReq(string? Od, string? Do);

    public sealed class CertyfikatReq
    {
        public byte[]? Certyfikat { get; set; }
        public byte[]? Klucz { get; set; }
        public string? Haslo { get; set; }
    }

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/ksef");

        g.MapGet("/status", async (AppDbContext db, CancellationToken ct) => Results.Ok(await Status(db, ct)));

        g.MapPut("/certyfikat", async (CertyfikatReq req, AppDbContext db, CancellationToken ct) =>
        {
            CertyfikatKsef nowy;
            try { nowy = KsefCertyfikat.Wczytaj(req.Certyfikat, req.Klucz, req.Haslo, DateTimeOffset.UtcNow); }
            catch (CertyfikatException e)
            {
                return Results.BadRequest(new { code = "ZLY_CERTYFIKAT", message = e.Message });
            }
            if (await db.CertyfikatyKsef.FirstOrDefaultAsync(ct) is { } obecny)
                (obecny.Certyfikat, obecny.Klucz, obecny.Dodano) = (nowy.Certyfikat, nowy.Klucz, nowy.Dodano);
            else db.CertyfikatyKsef.Add(nowy);
            await db.SaveChangesAsync(ct);
            return Results.Ok(await Status(db, ct));
        });

        g.MapDelete("/certyfikat", async (AppDbContext db, CancellationToken ct) =>
        {
            await db.CertyfikatyKsef.ExecuteDeleteAsync(ct);
            return Results.Ok(await Status(db, ct));
        });

        g.MapPost("/sprawdz", async (AppDbContext db, KsefClient ksef, CancellationToken ct) =>
        {
            var (u, sr, dostep) = await Kontekst(db, ct);
            if (BladNip(dostep.Nip) is { } bladNip) return bladNip;
            if (BrakLogowania(dostep) is { } brak) return brak;
            try
            {
                await ksef.Zaloguj(sr, dostep, ct);
                return Results.Ok(new
                {
                    ok = true,
                    srodowisko = sr,
                    info = dostep.Metoda(DateTimeOffset.UtcNow) == "certyfikat"
                        ? "Certyfikat działa — uwierzytelniono w KSeF."
                        : "Token działa — uwierzytelniono w KSeF.",
                });
            }
            catch (KsefException e)
            {
                return Results.Json(new { code = "KSEF_BLAD", message = e.Message }, statusCode: 502);
            }
        });

        g.MapPost("/wyslij", async (WyslijReq req, AppDbContext db, KsefClient ksef, CancellationToken ct) =>
        {
            var sale = await db.SalesInvoices.FindAsync(req.IdFaktury);
            if (sale is null) return Results.NotFound(new { code = "BRAK_FAKTURY", message = "Nie znaleziono faktury." });
            if (sale.Rodzaj is not (null or "" or "sprzedazy" or "korygujaca" or "uproszczona"))
                return Results.BadRequest(new { code = "NIEOBSLUGIWANY_RODZAJ", message = $"Wysyłka KSeF obsługuje faktury VAT, korygujące i uproszczone; rodzaj „{sale.Rodzaj}” wyślij ręcznie w Aplikacji Podatnika." });
            if (string.Equals(sale.Status, "robocza", StringComparison.OrdinalIgnoreCase))
                return Results.BadRequest(new { code = "ROBOCZA", message = "Najpierw wystaw fakturę (status robocza nie wchodzi do KSeF)." });
            if (string.Equals(sale.Status, "w_ksef", StringComparison.OrdinalIgnoreCase) || JpkV7Builder.CzyNrKsef(sale.KsefId)
                || await db.Wysylki.AnyAsync(w => w.Typ == "ksef" && w.DokumentId == sale.Id && (w.Status == "wyslana" || w.Status == "przyjeta"), ct))
                return Results.Json(new { code = "JUZ_WYSLANA", message = "Ta faktura została już wysłana do KSeF." }, statusCode: 409);
            var (u, sr, dostep) = await Kontekst(db, ct);
            if (BladNip(dostep.Nip) is { } bladNip) return bladNip;
            if (BrakLogowania(dostep) is { } brak) return brak;
            Fa3Builder.Dane dane;
            try { dane = await ZbudujDane(sale, u, db); }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            string xml;
            try { xml = Fa3Builder.Zbuduj(dane); }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            var walFa = Fa3Builder.Waliduj(xml, SchemasDir());
            if (!walFa.Ok && !walFa.Pominieta)
                return Results.BadRequest(new { code = "XSD", message = "FA(3) niezgodne ze schematem MF — wysyłka zablokowana.", bledy = walFa.Bledy });
            try
            {
                var sesja = await ksef.Zaloguj(sr, dostep, ct);
                var offline = sale.TrybKsef is "offline24" or "awaria";
                var wpis = new Wysylka
                {
                    Typ = "ksef", Formularz = $"FA {sale.Numer}", DokumentId = sale.Id, Xml = xml,
                    Okres = sale.DataSprzedazy.Length >= 7 ? sale.DataSprzedazy[..7] : "",
                };
                var wynik = await ksef.WyslijFakture(sr, sesja, xml, offline, async (sesjaRef, fakturaRef) =>
                {
                    wpis.SesjaRef = sesjaRef;
                    wpis.NumerReferencyjny = fakturaRef;
                    wpis.DataWyslania = WysylkiEndpoints.Teraz();
                    db.Wysylki.Add(wpis);
                    sale.Status = "w_ksef";
                    sale.KsefId = null;
                    await db.SaveChangesAsync(CancellationToken.None);
                }, ct);
                var upo = wynik.Kod == 200
                    ? await ksef.PobierzUpo(sr, sesja, wynik.SesjaRef, wynik.FakturaRef, CancellationToken.None) : null;
                WysylkiEndpoints.Zastosuj(wpis, wynik.Kod, wynik.KsefNumber is null ? wynik.Opis : $"Nr KSeF {wynik.KsefNumber}", upo);
                if (wynik.Kod >= 400) sale.Status = "wystawiona";
                else sale.KsefId = wynik.KsefNumber;
                await db.SaveChangesAsync(CancellationToken.None);
                if (wynik.Kod >= 400)
                    return Results.Json(new { code = "KSEF_ODRZUCONA", message = $"KSeF odrzucił fakturę ({wynik.Kod}: {wynik.Opis})." }, statusCode: 422);
                return Results.Ok(new
                {
                    ksefNumber = wynik.KsefNumber,
                    info = wynik.KsefNumber is null
                        ? "Przyjęto do przetworzenia — numer KSeF pobierzesz za chwilę w zakładce Deklaracje."
                        : "Przyjęto w KSeF.",
                });
            }
            catch (KsefException e)
            {
                return Results.Json(new { code = "KSEF_BLAD", message = e.Message }, statusCode: 502);
            }
        });

        // Podgląd FA(3) XML bez wysyłki (weryfikacja przed wysyłką).
        g.MapGet("/podglad", async (string idFaktury, AppDbContext db) =>
        {
            var sale = await db.SalesInvoices.FindAsync(idFaktury);
            if (sale is null) return Results.NotFound(new { code = "BRAK_FAKTURY", message = "Nie znaleziono faktury." });
            var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
            try
            {
                var xml = Fa3Builder.Zbuduj(await ZbudujDane(sale, u, db));
                var wal = Fa3Builder.Waliduj(xml, SchemasDir());
                return Results.Ok(new
                {
                    xml,
                    formCode = "FA (3)",
                    schemaVersion = "1-0E",
                    walidacja = new { ok = wal.Ok, bledy = wal.Bledy, pominieta = wal.Pominieta },
                });
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
        });

        // Odbiór faktur zakupowych (jestem nabywcą — Subject2).
        g.MapPost("/odbior", async (OdbiorReq req, AppDbContext db, KsefClient ksef, CancellationToken ct) =>
        {
            var (u, sr, dostep) = await Kontekst(db, ct);
            if (BladNip(dostep.Nip) is { } bladNip) return bladNip;
            if (BrakLogowania(dostep) is { } brak) return brak;
            var @do = DateTimeOffset.UtcNow;
            DateTimeOffset od = @do.AddDays(-30);
            if (req is { Od: { } o } && DateTimeOffset.TryParse(o, out var oo)) od = oo;
            if (req is { Do: { } d } && DateTimeOffset.TryParse(d, out var dd)) @do = dd.AddDays(1) < @do ? dd.AddDays(1) : @do;
            if (od >= @do) return Results.BadRequest(new { code = "ZLE_DANE", message = "Data „od” musi być wcześniejsza niż „do”." });
            if (@do - od > TimeSpan.FromDays(93)) return Results.BadRequest(new { code = "ZLE_DANE", message = "KSeF pozwala pobrać najwyżej 3 miesiące naraz — zawęź zakres dat." });
            try
            {
                var sesja = await ksef.Zaloguj(sr, dostep, ct);
                var meta = await ksef.MetadaneZakupow(sr, sesja, od, @do, ct: ct);
                return Results.Ok(new { srodowisko = sr, od, doDnia = @do, wynik = meta });
            }
            catch (KsefException e)
            {
                return Results.Json(new { code = "KSEF_BLAD", message = e.Message }, statusCode: 502);
            }
        });
    }

    private static string SchemasDir() =>
        Path.Combine(AppContext.BaseDirectory, "Schemas") is var a && Directory.Exists(a)
            ? a : Path.Combine(Directory.GetCurrentDirectory(), "Schemas");

    private const string Srodowisko = "prod";

    private static IResult? BladNip(string nip) =>
        nip.Length == 10 ? null : Results.BadRequest(new
        {
            code = "BRAK_NIP",
            message = "Uzupełnij NIP firmy (Ustawienia → Moja firma, 10 cyfr). " +
                "NIP musi zgadzać się z firmą, dla której masz token albo certyfikat KSeF (inaczej KSeF odrzuci logowanie).",
        });

    private static IResult? BrakLogowania(KsefPoswiadczenia dostep)
    {
        var teraz = DateTimeOffset.UtcNow;
        return dostep.Metoda(teraz) is not null ? null
            : Results.BadRequest(new { code = "BRAK_LOGOWANIA", message = dostep.PowodBraku(teraz) });
    }

    private static async Task<(TaxpayerSettings U, string Sr, KsefPoswiadczenia Dostep)> Kontekst(
        AppDbContext db, CancellationToken ct)
    {
        var u = await db.Settings.FindAsync([1], ct) ?? new TaxpayerSettings();
        return (u, Srodowisko, await KsefPoswiadczenia.Wczytaj(db, u, ct));
    }

    private static async Task<object> Status(AppDbContext db, CancellationToken ct)
    {
        var teraz = DateTimeOffset.UtcNow;
        var (_, sr, dostep) = await Kontekst(db, ct);
        return new
        {
            srodowisko = sr,
            skonfigurowany = dostep.Metoda(teraz) is not null,
            metoda = dostep.Metoda(teraz),
            certyfikat = dostep.Certyfikat is null ? null : KsefCertyfikat.Opisz(dostep.Certyfikat, teraz),
            api = KsefClient.BaseUrl(sr),
            aplikacja = "https://ksef.mf.gov.pl",
        };
    }

    private static async Task<Fa3Builder.Dane> ZbudujDane(Models.SalesInvoice e, TaxpayerSettings u, AppDbContext db)
    {
        Fa3Builder.Korekta? kor = null;
        if (e.Rodzaj == "korygujaca")
        {
            if (string.IsNullOrWhiteSpace(e.KorygujeNumer))
                throw new ArgumentException("Faktura korygująca: podaj numer faktury korygowanej.");
            var org = await db.SalesInvoices.FirstOrDefaultAsync(s => s.Numer == e.KorygujeNumer);
            var nrKsef = JpkV7Builder.CzyNrKsef(org?.KsefId) ? org!.KsefId!.Trim() : null;
            kor = new Fa3Builder.Korekta(e.KorygujeNumer!, org?.DataWystawienia ?? e.DataWystawienia, nrKsef, "Korekta wartości");
        }
        var pozycje = DtoMapper.ReadItems(e.PozycjeJson)
            .Select(p => new Fa3Builder.Pozycja(
                p.Nazwa,
                p.Ilosc,
                p.CenaNetto,
                MapujStawke(DtoMapper.CanonicalVatRate(p.StawkaVat))))
            .ToList();
        return new Fa3Builder.Dane(
            u.FirmaNip ?? "",
            u.FirmaNazwa ?? "", u.FirmaAdres ?? "",
            e.KontrahentNip ?? "", e.KontrahentNazwa ?? "", e.KontrahentAdres ?? "",
            e.Numer, e.DataWystawienia, string.IsNullOrWhiteSpace(e.DataSprzedazy) ? e.DataWystawienia : e.DataSprzedazy,
            pozycje,
            string.IsNullOrWhiteSpace(e.Waluta) ? "PLN" : e.Waluta!,
            e.KursNbp,
            string.IsNullOrWhiteSpace(e.TerminPlatnosci) ? null : e.TerminPlatnosci,
            !string.IsNullOrWhiteSpace(e.RachunekBankowy) ? e.RachunekBankowy
                : string.IsNullOrWhiteSpace(u.FirmaRachunek) ? null : u.FirmaRachunek,
            e.Mpp, e.Zal15, kor,
            string.IsNullOrWhiteSpace(e.RachunekBankowy) ? u.FirmaBank : null);
    }

    private static string MapujStawke(string canonical) => canonical switch
    {
        "0.23" => "23",
        "0.08" => "8",
        "0.05" => "5",
        "0" => "0",
        "zw" => "zw",
        "np" => "np",
        "oo" => "oo",
        _ => throw new ArgumentException($"Nieobsługiwana stawka VAT na fakturze: {canonical}."),
    };
}

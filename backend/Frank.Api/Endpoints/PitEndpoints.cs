using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

public static class PitEndpoints
{
    public sealed record ZeznanieReq(
        string Formularz, int Rok, Dictionary<string, JsonElement> Pola, PitRocznyBuilder.Adres? Adres,
        PitRocznyBuilder.ZalacznikPitO? PitO = null, int CelZlozenia = 1, string? Uzasadnienie = null);

    public sealed record PotwierdzenieReq(
        string Formularz, int Rok, string DataWyslania, string? NumerReferencyjny = null, bool MaUpo = false,
        string? Upo = null, int CelZlozenia = 1);

    public sealed record WyslijReq(ZeznanieReq Zeznanie, decimal? Przychod = null, bool Potwierdzam = false);

    public const string NieWiadomo = "Nie wiadomo, czy urząd odebrał zeznanie. Sprawdź to w e-Urzędzie Skarbowym. Jeśli go tam nie ma, usuń ten wpis i wyślij ponownie.";

    private static readonly SemaphoreSlim Kolejka = new(1, 1);

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/pit/roczny");

        g.MapPost("/podglad", async (ZeznanieReq req, AppDbContext db) =>
        {
            try
            {
                var (_, xml, wal) = await Zbuduj(req, db);
                return Results.Ok(new { xml, walidacja = new { ok = wal.Ok, bledy = wal.Bledy, pominieta = wal.Pominieta } });
            }
            catch (PitRocznyException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
        });

        g.MapPost("/zapisz", async (ZeznanieReq req, AppDbContext db) =>
        {
            string xml;
            PitRocznyBuilder.Wzor wzor;
            XsdWalidator.Wynik wal;
            try
            {
                (wzor, xml, wal) = await Zbuduj(req, db);
            }
            catch (PitRocznyException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            if (!CzySprawdzony(wal)) return Niesprawdzony(wal);
            var okres = req.Rok.ToString();
            var zlozone = await db.Wysylki.AsNoTracking().AnyAsync(w =>
                w.Typ == "pit" && w.Okres == okres && (w.Status == "wyslana" || w.Status == "przyjeta"));
            if (req.CelZlozenia == 1 && zlozone)
                return Results.Json(new { code = "JUZ_ZLOZONE", message = "Zeznanie za ten rok jest już oznaczone jako złożone. Jeśli chcesz je poprawić, przygotuj korektę." }, statusCode: 409);
            var stary = await db.Wysylki.FirstOrDefaultAsync(w => w.Typ == "pit" && w.Okres == okres && w.Status == "przygotowana");
            var wpis = stary ?? new Wysylka { Typ = "pit", Okres = okres, Status = "przygotowana" };
            wpis.Formularz = wzor.Formularz;
            wpis.CelZlozenia = req.CelZlozenia;
            wpis.DataWyslania = WysylkiEndpoints.Teraz();
            wpis.Opis = "Plik zgodny ze wzorem MF. Frank go nie wysłał — złóż zeznanie w e-Urzędzie Skarbowym.";
            wpis.Kwota = Doplata(req);
            wpis.Xml = xml;
            if (stary is null) db.Wysylki.Add(wpis);
            await db.SaveChangesAsync();
            return Results.Ok(new { wpis = WysylkaDto.Z(wpis), xml });
        });

        g.MapGet("/bramka", (EDeklaracjeGateway bramka) => Results.Ok(new { testowa = bramka.Testowa }));

        g.MapPost("/wyslij", async (WyslijReq req, AppDbContext db, EDeklaracjeGateway bramka, CancellationToken ct) =>
        {
            if (!req.Potwierdzam)
                return Results.BadRequest(new { code = "BEZ_POTWIERDZENIA", message = "Potwierdź, że chcesz złożyć zeznanie." });
            if (req.Przychod is not >= 0)
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Podaj przychód z poprzedniego zeznania. Wpisz 0, jeśli go nie było." });
            var dzis = DateOnly.FromDateTime(JpkV7Builder.CzasPolski().DateTime);
            if (!bramka.Testowa && !MoznaZlozyc(req.Zeznanie.Rok, dzis))
                return Results.Json(new { code = "ZA_WCZESNIE", message = $"Zeznanie za {req.Zeznanie.Rok} wyślesz od 15.02.{req.Zeznanie.Rok + 1}." }, statusCode: 409);
            string xml, podpisany;
            PitRocznyBuilder.Wzor wzor;
            try
            {
                (wzor, xml, var wal) = await Zbuduj(req.Zeznanie, db);
                if (!CzySprawdzony(wal)) return Niesprawdzony(wal);
                podpisany = EDeklaracjeGateway.DodajDaneAutoryzujace(xml, req.Przychod.Value);
            }
            catch (Exception e) when (e is PitRocznyException or ArgumentException)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }

            Wysylka wpis;
            await Kolejka.WaitAsync(ct);
            try
            {
                var okres = req.Zeznanie.Rok.ToString();
                var wpisy = await db.Wysylki.Where(w => w.Typ == "pit" && w.Okres == okres).ToListAsync(ct);
                if (wpisy.Any(w => w.Status == "wyslana" && w.KodStatusu is not null))
                    return Results.Json(new { code = "W_TOKU", message = "Poprzednia wysyłka tego zeznania nie ma jeszcze wyniku. Sprawdź ją w Deklaracjach." }, statusCode: 409);
                if (req.Zeznanie.CelZlozenia == 1 && wpisy.Any(w => w.Status is "wyslana" or "przyjeta"))
                    return Results.Json(new { code = "JUZ_ZLOZONE", message = "Zeznanie za ten rok jest już złożone. Jeśli chcesz je poprawić, przygotuj korektę." }, statusCode: 409);
                var gotowy = wpisy.FirstOrDefault(w => w.Status == "przygotowana");
                wpis = gotowy ?? new Wysylka { Typ = "pit", Okres = okres };
                wpis.Formularz = wzor.Formularz;
                wpis.Zrodlo = "frank";
                wpis.CelZlozenia = req.Zeznanie.CelZlozenia;
                wpis.Kwota = Doplata(req.Zeznanie);
                wpis.Xml = podpisany;
                wpis.Upo = null;
                wpis.NumerReferencyjny = null;
                wpis.DataWyslania = WysylkiEndpoints.Teraz();
                wpis.Status = "wyslana";
                wpis.KodStatusu = 0;
                wpis.Opis = Oznacz(NieWiadomo, bramka.Testowa);
                if (gotowy is null) db.Wysylki.Add(wpis);
                await db.SaveChangesAsync(CancellationToken.None);
            }
            finally
            {
                Kolejka.Release();
            }

            try
            {
                Zapisz(wpis, await bramka.Wyslij(podpisany, CancellationToken.None), bramka.Testowa);
                await db.SaveChangesAsync(CancellationToken.None);
            }
            catch (EDeklaracjeException e) when (e.Niepewne)
            {
                return Results.Json(new { code = "NIEPEWNE", message = $"{e.Message} {NieWiadomo}" }, statusCode: 502);
            }
            catch (EDeklaracjeException e)
            {
                wpis.Status = "przygotowana";
                wpis.KodStatusu = null;
                wpis.Xml = xml;
                wpis.Opis = Oznacz($"Zeznanie nie zostało wysłane. {e.Message}", bramka.Testowa);
                await db.SaveChangesAsync(CancellationToken.None);
                return Results.Json(new { code = "NIE_WYSLANO", message = $"Zeznanie nie zostało wysłane. {e.Message}" }, statusCode: 502);
            }

            if (await bramka.CzekajNaWynik(wpis.NumerReferencyjny!, ct) is { } wynik)
            {
                Zapisz(wpis, wynik, bramka.Testowa);
                await db.SaveChangesAsync(CancellationToken.None);
            }
            return Results.Ok(WysylkaDto.Z(wpis));
        });

        g.MapPost("/potwierdzenie", async (PotwierdzenieReq req, AppDbContext db) =>
        {
            if (req.Formularz is not ("PIT-28" or "PIT-36" or "PIT-36L") || req.Rok is < 2000 or > 2100)
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Podaj formularz i rok zeznania." });
            if (!DateOnly.TryParseExact(req.DataWyslania, "yyyy-MM-dd", out _))
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Podaj datę złożenia zeznania." });
            var numer = string.IsNullOrWhiteSpace(req.NumerReferencyjny) ? null : req.NumerReferencyjny.Trim();
            var upo = string.IsNullOrWhiteSpace(req.Upo) ? null : req.Upo.TrimStart('\uFEFF').Trim();
            if (upo is not null)
            {
                if (!CzytajUpo(upo, out var zUpo))
                    return Results.BadRequest(new { code = "ZLE_UPO", message = "To nie jest plik UPO w XML. Wybierz UPO pobrane z urzędu albo wpisz sam numer." });
                numer ??= zUpo;
            }
            var okres = req.Rok.ToString();
            var cel = req.CelZlozenia == 2 ? 2 : 1;
            var wpisy = await db.Wysylki.Where(w => w.Typ == "pit" && w.Okres == okres).ToListAsync();
            if (wpisy.Any(w => w.CelZlozenia == cel && w.Status is "wyslana" or "przyjeta" && w.KodStatusu is > 0 && w.Zrodlo == "frank"))
                return Results.Json(new { code = "WYSLANE_Z_FRANKA", message = "To zeznanie wysłał Frank i sam pobiera jego status." }, statusCode: 409);
            var wpis = wpisy.FirstOrDefault(w => w.Status == "przygotowana" && w.CelZlozenia == cel)
                ?? wpisy.Where(w => w.Status is "wyslana" or "przyjeta" && w.CelZlozenia == cel)
                    .OrderByDescending(w => w.DataWyslania, StringComparer.Ordinal).FirstOrDefault();
            if (wpis is null)
            {
                wpis = new Wysylka { Typ = "pit", Okres = okres, Zrodlo = "recznie", CelZlozenia = cel };
                db.Wysylki.Add(wpis);
            }
            wpis.Formularz = req.Formularz;
            wpis.DataWyslania = req.DataWyslania;
            wpis.NumerReferencyjny = numer ?? wpis.NumerReferencyjny;
            wpis.Upo = upo ?? wpis.Upo;
            if (wpis.KodStatusu == 0) wpis.KodStatusu = null;
            var potwierdzone = req.MaUpo || !string.IsNullOrEmpty(wpis.Upo);
            wpis.Status = potwierdzone ? "przyjeta" : "wyslana";
            if (wpis.Zrodlo != "ifirma") wpis.Opis = potwierdzone
                ? "Złożone poza Frankiem, urzędowe potwierdzenie wpisane ręcznie."
                : "Złożone poza Frankiem, bez urzędowego potwierdzenia.";
            await db.SaveChangesAsync();
            return Results.Ok(WysylkaDto.Z(wpis));
        });
    }

    public static bool MoznaZlozyc(int rok, DateOnly dzis) => dzis >= new DateOnly(rok + 1, 2, 15);

    public static void Zapisz(Wysylka w, EDeklaracjeGateway.Stan stan, bool testowa)
    {
        if (!string.IsNullOrEmpty(stan.NumerReferencyjny)) w.NumerReferencyjny = stan.NumerReferencyjny;
        WysylkiEndpoints.Zastosuj(w, stan.Kod, Oznacz(stan.Opis, testowa), stan.Upo);
    }

    private static string Oznacz(string opis, bool testowa) => testowa ? $"BRAMKA TESTOWA. {opis}" : opis;

    private static decimal Doplata(ZeznanieReq req) =>
        req.Pola.TryGetValue("P_237", out var k) && k.ValueKind == JsonValueKind.Number ? k.GetDecimal() : 0m;

    public static bool CzySprawdzony(XsdWalidator.Wynik wal) => wal.Ok && !wal.Pominieta;

    public static bool CzytajUpo(string xml, out string? numer)
    {
        numer = null;
        try
        {
            using var reader = XmlReader.Create(new StringReader(xml),
                new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            var doc = XDocument.Load(reader);
            var potwierdzenie = doc.Descendants().FirstOrDefault(e => e.Name.LocalName is "Potwierdzenie" or "UPO");
            var nr = potwierdzenie?.Descendants().FirstOrDefault(e => e.Name.LocalName == "NumerReferencyjny");
            numer = string.IsNullOrWhiteSpace(nr?.Value) ? null : nr.Value.Trim();
            return numer is not null;
        }
        catch (XmlException)
        {
            return false;
        }
    }

    private static IResult Niesprawdzony(XsdWalidator.Wynik wal) => Results.BadRequest(new
    {
        code = wal.Pominieta ? "XSD_POMINIETA" : "XSD",
        message = wal.Pominieta
            ? $"Nie udało się sprawdzić pliku ze schematem MF, więc nie został zapisany. {wal.Bledy.LastOrDefault()}"
            : wal.Bledy.Any(b => b.Contains(":KodUrzedu'", StringComparison.Ordinal))
                ? "Wzór zeznania nie przyjmuje wybranego urzędu skarbowego. Zeznanie składa się do urzędu właściwego dla miejsca zamieszkania, nie do urzędu wyspecjalizowanego."
                : $"Plik nie jest zgodny ze schematem MF: {wal.Bledy.FirstOrDefault()}",
        bledy = wal.Bledy,
    });

    private static async Task<(PitRocznyBuilder.Wzor, string, XsdWalidator.Wynik)> Zbuduj(ZeznanieReq req, AppDbContext db)
    {
        if (req.CelZlozenia is not (1 or 2)) throw new PitRocznyException("Cel złożenia: 1 (złożenie) albo 2 (korekta).");
        var wzor = PitRocznyBuilder.ZnajdzWzor(req.Formularz, req.Rok);
        var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
        var zeznanie = new PitRocznyBuilder.Zeznanie(
            new(u.FirmaNip ?? "", u.WlascicielImie ?? "", u.WlascicielNazwisko ?? "", u.WlascicielDataUrodzenia ?? "", u.KodUrzedu ?? ""),
            req.Adres ?? new(null, null, null, null, null, null, null, null),
            req.Pola, req.PitO, req.CelZlozenia, req.Uzasadnienie);
        var xml = PitRocznyBuilder.Zbuduj(wzor, zeznanie, SchemasDir());
        return (wzor, xml, PitRocznyBuilder.Waliduj(wzor, xml, SchemasDir()));
    }

    private static string SchemasDir() =>
        Path.Combine(AppContext.BaseDirectory, "Schemas") is var a && Directory.Exists(a)
            ? a : Path.Combine(Directory.GetCurrentDirectory(), "Schemas");
}

using Frank.Api.Data;
using Frank.Api.Models;
using Frank.Api.Reference;
using Frank.Api.Services;
using Frank.Api.Tax;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Endpoints;

// Eksport ZUS DRA do KEDU 5.7 (oficjalny format wymiany ZUS, XSD z BIP).
// Import: Płatnik (Dokumenty wprowadzone → Importuj dokumenty) albo ePłatnik
// (Dokumenty ubezpieczeniowe → Import KEDU); podpis i wysyłka Profilem
// Zaufanym / kwalifikowanym już w Płatniku/ePłatniku. Bezpośrednie API ZUS
// (EWD) wymaga podpisu XAdES — stąd model plikowy, jak w wFirma/inFakt.
public static class ZusEndpoints
{
    public sealed record KeduReq(
        string Miesiac,
        decimal Emerytalne, decimal Rentowe, decimal Chorobowe, decimal Wypadkowe,
        decimal Zdrowotna, decimal Fp,
        decimal PodstawaEmerytalnaRentowa, decimal PodstawaChorobowa,
        decimal PodstawaWypadkowa, decimal PodstawaZdrowotna,
        decimal StopaWypadkowa = 1.67m,
        string? KodTytulu = null, string? Imie = null, string? Nazwisko = null,
        decimal? DochodPoprzedniMiesiac = null, decimal? PrzychodYtd = null,
        ZusKeduBuilder.Roczne? Roczne = null, string? Pesel = null, bool ChorobowePlatne = false);

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/zus");

        // Propozycja wartości (z wyliczeń aplikacji) + gotowy KEDU jednym wywołaniem.
        g.MapGet("/kedu-propozycja", async (string miesiac, AppDbContext db) =>
        {
            try
            {
                var prop = await Propozycja(miesiac, db);
                return Results.Ok(prop);
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
        });

        g.MapPost("/kedu", async (KeduReq req, AppDbContext db) =>
        {
            var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
            if (!System.Text.RegularExpressions.Regex.IsMatch(req.Miesiac, @"^\d{4}-\d{2}$"))
                return Results.BadRequest(new { code = "ZLE_DANE", message = "Miesiąc RRRR-MM." });
            var wakacje = u.WakacjeSkladkoweMiesiac == req.Miesiac ? new ZusKeduBuilder.Wakacje(req.ChorobowePlatne) : null;
            if (wakacje is not null && RozliczenieRoczne(req.Miesiac, [], [], u) is not null)
                return Results.BadRequest(new { code = "WAKACJE", message = UwagaWakacjeKwiecien });
            var roczne = req.Miesiac.EndsWith("-04", StringComparison.Ordinal) && req.Roczne is { Podstawa: > 0 } ? req.Roczne : null;
            var di = new ZusKeduBuilder.Dochod(
                u.FormaOpodatkowania ?? "liniowy",
                req.DochodPoprzedniMiesiac ?? 0, req.PodstawaZdrowotna, req.PrzychodYtd ?? 0);
            var dane = new ZusKeduBuilder.Dane(
                req.Miesiac,
                new ZusKeduBuilder.Platnik(
                    u.FirmaNip ?? "", u.FirmaRegon,
                    Skrot(u.FirmaNazwa ?? "", 31), req.Nazwisko, req.Imie, req.Pesel),
                new ZusKeduBuilder.Fundusze(
                    req.Emerytalne, req.Rentowe, req.Chorobowe, req.Wypadkowe,
                    req.Zdrowotna, req.Fp),
                req.KodTytulu ?? u.ZusKodTytulu ?? KodZDomyslnego(u.ZusSchemat),
                req.PodstawaEmerytalnaRentowa, req.PodstawaChorobowa,
                req.PodstawaWypadkowa, req.PodstawaZdrowotna,
                req.StopaWypadkowa <= 0 ? 1.67m : req.StopaWypadkowa,
                di, roczne, WysylkiEndpoints.Teraz()[..10], wakacje);
            string xml;
            try { xml = ZusKeduBuilder.Zbuduj(dane); }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { code = "ZLE_DANE", message = e.Message });
            }
            var wal = ZusKeduBuilder.Waliduj(xml, SchemasDir());
            if (!wal.Ok && !wal.Pominieta)
                return Results.BadRequest(new { code = "XSD", message = "KEDU niezgodne ze schematem ZUS.", bledy = wal.Bledy });
            var stary = await db.Wysylki.FirstOrDefaultAsync(w =>
                w.Typ == "zus" && w.Okres == req.Miesiac && w.Status == "przygotowana");
            var wpis = stary ?? new Wysylka { Typ = "zus", Okres = req.Miesiac, Status = "przygotowana" };
            wpis.Formularz = "ZUS DRA";
            wpis.DataWyslania = WysylkiEndpoints.Teraz();
            wpis.Opis = wakacje is null
                ? "Plik KEDU pobrany — zaimportuj w ePłatniku, podpisz i wyślij."
                : "Plik KEDU z DRA i RCA (wakacje składkowe) pobrany — zaimportuj w ePłatniku, podpisz i wyślij oba dokumenty.";
            wpis.Kwota = wakacje is not null
                ? req.Zdrowotna + (req.ChorobowePlatne ? req.Chorobowe : 0)
                : req.Emerytalne + req.Rentowe + req.Chorobowe + req.Wypadkowe + req.Zdrowotna + req.Fp + (roczne?.Doplata ?? 0);
            wpis.Xml = xml;
            if (stary is null) db.Wysylki.Add(wpis);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                xml,
                walidacja = new { ok = wal.Ok, bledy = wal.Bledy, pominieta = wal.Pominieta },
                importInfo = "Import: Płatnik → Dokumenty wprowadzone → Importuj dokumenty, albo ePłatnik → Import KEDU.",
            });
        });
    }

    private static string SchemasDir() =>
        Path.Combine(AppContext.BaseDirectory, "Schemas") is var a && Directory.Exists(a)
            ? a : Path.Combine(Directory.GetCurrentDirectory(), "Schemas");

    private static string Skrot(string s, int max) =>
        string.IsNullOrWhiteSpace(s) ? "-" : s.Trim().Length <= max ? s.Trim() : s.Trim()[..max];

    private static string KodZDomyslnego(string? schemat) => schemat switch
    {
        "start" or "ulgowy" => "05 40",
        "preferencyjny" => "05 70",
        "maly_plus" or "maly" => "05 90",
        _ => "05 10",
    };

    public static bool CzyChorobowe(decimal podstawa, decimal spoleczne)
    {
        if (spoleczne <= 0) return false;
        var z = ZusKeduBuilder.ProponujPodzial(podstawa, true, 0, 0);
        var bez = z.Emerytalne + z.Rentowe + z.Wypadkowe;
        return Math.Abs(spoleczne - bez - z.Chorobowe) <= Math.Abs(spoleczne - bez);
    }

    public sealed record PodstawyMiesiaca(decimal DochodPoprzedni, decimal PrzychodYtd, decimal? PrzychodPoSpolecznych);

    public static PodstawyMiesiaca Podstawy(string miesiac, List<SalesInvoice> sales, List<CostInvoice> costs, TaxpayerSettings u)
    {
        var start = u.DataRozpoczeciaDzialalnosci is { Length: >= 7 } d ? d[..7] : "";
        static string Wczesniejszy(string m) =>
            DateOnly.ParseExact(m + "-01", "yyyy-MM-dd").AddMonths(-1).ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture);
        decimal Zaplacone(string m)
        {
            var za = Wczesniejszy(m);
            return string.CompareOrdinal(za, start) < 0 ? 0m : TaxAggregator.Aggregate(za, [], [], u).ZusSpoleczne;
        }
        var poprz = Wczesniejszy(miesiac);
        var p = TaxAggregator.Aggregate(poprz, sales, costs, u);
        decimal przychodYtd = 0, spolYtd = 0;
        for (var m = 1; m <= int.Parse(miesiac[5..]); m++)
        {
            var klucz = $"{miesiac[..4]}-{m:D2}";
            przychodYtd += TaxAggregator.Aggregate(klucz, sales, [], u).PrzychodNetto;
            spolYtd += Zaplacone(klucz);
        }
        var rok = miesiac[..4];
        var nieznany = !sales.Any(s => s.DataSprzedazy.StartsWith(rok + "-", StringComparison.Ordinal))
            && !costs.Any(c => c.DataKsiegowania.StartsWith(rok + "-", StringComparison.Ordinal))
            && sales.Any(s => string.CompareOrdinal(s.DataSprzedazy, rok + "-12-31") > 0);
        return new(
            Math.Max(0, Money.Round2(p.PrzychodNetto - p.KosztyNettoPit - Zaplacone(poprz))),
            Money.Round2(przychodYtd), nieznany ? null : Math.Max(0, Money.Round2(przychodYtd - spolYtd)));
    }

    private const string UwagaWakacje =
        "Wakacje składkowe: plik zawiera DRA i raport RCA. Składki społeczne poniżej płaci budżet państwa, Ty płacisz zdrowotną. FP nie wykazujesz. Raport RCA wymaga imienia, nazwiska i PESEL.";

    private const string UwagaWakacjeKwiecien =
        "Wakacje składkowe w kwietniu: DRA zawiera też roczne rozliczenie zdrowotnej, a tego połączenia Frank nie obsługuje. Przygotuj ten miesiąc w ePłatniku.";

    public static ZusKeduBuilder.Roczne? RozliczenieRoczne(string miesiac, List<SalesInvoice> sales, List<CostInvoice> costs, TaxpayerSettings u)
    {
        if (!miesiac.EndsWith("-04", StringComparison.Ordinal)) return null;
        var rok = int.Parse(miesiac[..4]) - 1;
        var start = u.DataRozpoczeciaDzialalnosci is { Length: >= 7 } d ? d[..7] : "";
        var miesiace = Enumerable.Range(1, 12).Select(m => $"{rok}-{m:D2}").Where(m => string.CompareOrdinal(m, start) >= 0).ToList();
        if (miesiace.Count == 0) return null;
        if (u.FormaOpodatkowania != "ryczalt" || Podstawy($"{rok}-12", sales, costs, u).PrzychodPoSpolecznych is not decimal przychod)
            return new(rok, 0, 0, 0, 0);
        var suma = miesiace.Sum(m => ZusCalc.Miesieczny(u, null, m, Podstawy(m, sales, costs, u).PrzychodPoSpolecznych).Zdrowotna);
        var podstawa = ZusCalc.PodstawaZdrowotnej("ryczalt", ZusCalc.RyczaltZdrowotna(przychod, rok), 0, $"{rok}-12") * miesiace.Count;
        return new(rok, przychod, podstawa, Money.Round2(podstawa * 0.09m), suma);
    }

    public static string? UwagaRoczna(string miesiac, TaxpayerSettings u, ZusKeduBuilder.Roczne? roczne)
    {
        if (roczne is null) return null;
        if (roczne.Podstawa > 0)
            return $" Blok XII (roczna zdrowotna za {roczne.Rok}) wyliczony z faktur we Franku: sprawdź przychód i sumę składek z wysłanych DRA.";
        var poprz = roczne.Rok;
        var kwota = u.ZdrowotnaDoplataRok == poprz && u.ZdrowotnaDoplataRoczna is > 0
            ? $" (dopłata {u.ZdrowotnaDoplataRoczna.Value.ToString("N2", System.Globalization.CultureInfo.GetCultureInfo("pl-PL"))} zł)"
            : "";
        return $" DRA za kwiecień zawiera też roczne rozliczenie zdrowotnej za {poprz}{kwota}. Frank nie ma danych do bloku XII: wpisz kwoty poniżej.";
    }

    private static async Task<object> Propozycja(string miesiac, AppDbContext db)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(miesiac, @"^\d{4}-\d{2}$"))
            throw new ArgumentException("Miesiąc RRRR-MM.");
        var u = await db.Settings.FindAsync(1) ?? new TaxpayerSettings();
        var sales = await db.SalesInvoices.ToListAsync();
        var costs = await db.CostInvoices.ToListAsync();
        // Zdrowotna za miesiąc liczona od dochodu z POPRZEDNIEGO miesiąca (art. 81 ust. 2 i 2a
        // ustawy o świadczeniach) — ten sam dochód trafia do bloku XI DRA.
        var (dochodPoprz, przychodYtd, przychodPoSpolecznych) = Podstawy(miesiac, sales, costs, u);
        var zus = ZusCalc.Miesieczny(u, dochodMies: dochodPoprz, miesiac: miesiac,
            przychodRocznyPoSpolecznych: u.FormaOpodatkowania == "ryczalt" ? przychodPoSpolecznych : null);
        var wakacje = u.WakacjeSkladkoweMiesiac == miesiac;
        var stawki = Slowniki.StawkiMiesiaca(miesiac);
        decimal podstawa = u.ZusSchemat switch
        {
            "preferencyjny" => stawki.PreferencyjnaBaza,
            "start" or "ulgowy" => 0m,
            "maly_plus" or "maly" => 0m, // podstawa od dochodu — uzupełnij ręcznie
            _ => ZusCalc.PodstawaSchematu("duzy", stawki)!.Value,
        };
        var spoleczneMiesiaca = wakacje ? ZusCalc.SpoleczneNaRok(u, int.Parse(miesiac[..4])) : zus.Spoleczne;
        var split = ZusKeduBuilder.ProponujPodzial(podstawa, CzyChorobowe(podstawa, spoleczneMiesiaca), zus.Zdrowotna, zus.Fp);
        if (u.ZusSchemat is "maly_plus" or "maly")
            split = split with { Emerytalne = 0, Rentowe = 0, Chorobowe = 0, Wypadkowe = 0 };
        var roczne = RozliczenieRoczne(miesiac, sales, costs, u);
        var podstZdr = ZusCalc.PodstawaZdrowotnej(u.FormaOpodatkowania, zus.Zdrowotna, dochodPoprz, miesiac);
        return new
        {
            miesiac,
            spoleczne = zus.Spoleczne,
            zdrowotna = zus.Zdrowotna,
            fp = zus.Fp,
            razem = zus.Razem,
            emerytalne = split.Emerytalne,
            rentowe = split.Rentowe,
            chorobowe = split.Chorobowe,
            wypadkowe = split.Wypadkowe,
            podstawaEmerytalnaRentowa = podstawa,
            podstawaChorobowa = split.Chorobowe > 0 ? podstawa : 0,
            podstawaWypadkowa = podstawa,
            podstawaZdrowotna = podstZdr,
            stopaWypadkowa = 1.67m,
            kodTytulu = u.ZusKodTytulu ?? KodZDomyslnego(u.ZusSchemat),
            dochodPoprzedniMiesiac = Money.Round2(dochodPoprz),
            przychodYtd = u.FormaOpodatkowania == "ryczalt" ? przychodPoSpolecznych ?? 0 : przychodYtd,
            roczne,
            wakacje,
            uwaga = (u.ZusSchemat is "maly_plus" or "maly"
                ? "Mały ZUS Plus: podstawa od dochodu — uzupełnij podział na fundusze ręcznie przed pobraniem KEDU." + (wakacje ? " " + UwagaWakacje : "")
                : wakacje
                    ? roczne is null ? UwagaWakacje : UwagaWakacjeKwiecien
                    : "Podział na fundusze wg stóp ustawowych — zweryfikuj w Płatniku po imporcie.") 
                + (u.FormaOpodatkowania == "ryczalt" && przychodPoSpolecznych is null
                    ? $" Brak faktur za {miesiac[..4]}: wpisz przychód od stycznia po odjęciu zapłaconych składek społecznych." : "")
                + (wakacje ? null : UwagaRoczna(miesiac, u, roczne)),
        };
    }
}

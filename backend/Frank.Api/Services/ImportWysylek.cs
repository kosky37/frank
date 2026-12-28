using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Frank.Api.Data;
using Frank.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Services;

public sealed record ImportWpis(
    string? Typ, string? Formularz, string? Okres, string? Status, string? DataWyslania = null,
    string? NumerReferencyjny = null, int CelZlozenia = 1, int? KodStatusu = null,
    string? Opis = null, decimal? Kwota = null, string? Upo = null, string? Xml = null);

public sealed record ImportWynikWpisu(
    string Typ, string Formularz, string Okres, int CelZlozenia, string Status,
    string DataWyslania, string Wynik, string? Powod);

public sealed record ImportWynik(
    bool Podglad, int Dodane, int Uzupelnione, int BezZmian, int Konflikty, List<ImportWynikWpisu> Wpisy);

public sealed class ImportException(string message) : Exception(message);

public static partial class ImportWysylek
{
    private static readonly SemaphoreSlim Blokada = new(1, 1);

    [GeneratedRegex(@"^\d{4}(-(0[1-9]|1[0-2]))?$")]
    private static partial Regex WzorOkresu();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)?)?$")]
    private static partial Regex WzorDaty();

    public static bool CzyAktywna(Wysylka w) => w.Status is "wyslana" or "przyjeta";

    public static async Task<ImportWynik> Importuj(
        AppDbContext db, string? zrodlo, IReadOnlyList<ImportWpis> wpisy, bool podglad, CancellationToken ct = default)
    {
        if (zrodlo != "ifirma") throw new ImportException("Nieznane źródło importu.");
        if (wpisy.Count == 0) throw new ImportException("Lista deklaracji jest pusta.");
        var nowe = wpisy.Select((w, i) => Sprawdz(w, i + 1, zrodlo)).ToList();

        await Blokada.WaitAsync(ct);
        try
        {
            var baza = await db.Wysylki.Where(w => w.Typ != "ksef").ToListAsync(ct);
            var wyniki = new List<ImportWynikWpisu>();
            foreach (var n in nowe)
            {
                var (wynik, powod) = Dopasuj(baza, n);
                if (wynik == "dodany")
                {
                    baza.Add(n);
                    if (!podglad) db.Wysylki.Add(n);
                }
                wyniki.Add(new ImportWynikWpisu(
                    n.Typ, n.Formularz, n.Okres, n.CelZlozenia, n.Status, n.DataWyslania, wynik, powod));
            }
            if (podglad) db.ChangeTracker.Clear();
            else await db.SaveChangesAsync(ct);
            int Ile(string wynik) => wyniki.Count(w => w.Wynik == wynik);
            return new ImportWynik(podglad, Ile("dodany"), Ile("uzupelniony"), Ile("bez_zmian"), Ile("konflikt"), wyniki);
        }
        finally
        {
            Blokada.Release();
        }
    }

    private static (string Wynik, string? Powod) Dopasuj(List<Wysylka> baza, Wysylka n)
    {
        if (n.NumerReferencyjny is not null
            && baza.FirstOrDefault(w => string.Equals(w.NumerReferencyjny, n.NumerReferencyjny, StringComparison.OrdinalIgnoreCase)) is { } tenSam)
        {
            if (tenSam.Typ != n.Typ || tenSam.Okres != n.Okres)
                return ("konflikt", "Ten numer referencyjny ma już wpis za inny okres.");
            return tenSam.Zrodlo == "frank" ? ("bez_zmian", "Wysłane z Franka.") : Uzupelnij(tenSam, n);
        }

        var okres = baza.Where(w => w.Typ == n.Typ && w.Okres == n.Okres && w.CelZlozenia == n.CelZlozenia
            && Rodzina(w.Formularz) == Rodzina(n.Formularz)).ToList();

        if (okres.FirstOrDefault(w => w.Zrodlo == n.Zrodlo
                && (w.NumerReferencyjny is null || n.NumerReferencyjny is null)
                && (w.Status == "odrzucona") == (n.Status == "odrzucona")
                && TenSamDzien(w, n)) is { } powtorzony)
            return Uzupelnij(powtorzony, n);

        if (n.Status == "odrzucona") return ("dodany", null);

        if (okres.FirstOrDefault(w => w.Zrodlo == "recznie" && CzyAktywna(w) && w.NumerReferencyjny is null
                && (n.CelZlozenia == 1 || TenSamDzien(w, n))) is { } reczny)
            return Uzupelnij(reczny, n);

        if (n.CelZlozenia == 1 && okres.FirstOrDefault(w => CzyAktywna(w)
                && (w.Zrodlo != n.Zrodlo || w.NumerReferencyjny is null || n.NumerReferencyjny is null)) is { } inny)
            return ("konflikt", inny.Zrodlo == "frank"
                ? "Frank ma już własną wysyłkę za ten okres."
                : "Za ten okres jest już inne złożenie.");

        if (okres.FirstOrDefault(w => w.Status == "przygotowana") is { } przygotowany)
            return Uzupelnij(przygotowany, n);

        return ("dodany", null);
    }

    private static string Rodzina(string formularz) =>
        formularz.StartsWith("JPK_V7", StringComparison.Ordinal) ? "JPK_V7" : formularz;

    private static bool TenSamDzien(Wysylka a, Wysylka b) =>
        a.DataWyslania.Length < 10 || b.DataWyslania.Length < 10 || a.DataWyslania[..10] == b.DataWyslania[..10];

    private static (string Wynik, string? Powod) Uzupelnij(Wysylka w, Wysylka n)
    {
        var przed = Odcisk(w);
        if (w.Zrodlo != n.Zrodlo)
        {
            w.Zrodlo = n.Zrodlo;
            w.Status = n.Status;
            w.DataWyslania = n.DataWyslania;
            w.KodStatusu = n.KodStatusu;
            w.Opis = n.Opis;
            w.Kwota = n.Kwota;
            w.Upo = n.Upo;
            w.Xml = n.Xml;
        }
        else
        {
            if (w.Status != "przyjeta" || n.Status != "wyslana") w.Status = n.Status;
            if (n.DataWyslania.Length >= w.DataWyslania.Length) w.DataWyslania = n.DataWyslania;
            w.KodStatusu = n.KodStatusu ?? w.KodStatusu;
            w.Opis = n.Opis ?? w.Opis;
            w.Kwota = n.Kwota ?? w.Kwota;
            w.Upo = n.Upo ?? w.Upo;
            w.Xml = n.Xml ?? w.Xml;
        }
        w.Formularz = n.Formularz;
        w.CelZlozenia = n.CelZlozenia;
        w.NumerReferencyjny ??= n.NumerReferencyjny;
        return przed == Odcisk(w) ? ("bez_zmian", null) : ("uzupelniony", null);
    }

    private static (string, string, int, string, string, string?, int?, string?, decimal?, string?, string?) Odcisk(Wysylka w) =>
        (w.Zrodlo, w.Formularz, w.CelZlozenia, w.Status, w.DataWyslania, w.NumerReferencyjny,
            w.KodStatusu, w.Opis, w.Kwota, w.Upo, w.Xml);

    private static Wysylka Sprawdz(ImportWpis? w, int nr, string zrodlo)
    {
        ImportException Blad(string opis) => new($"Pozycja {nr}: {opis}");
        if (w is null) throw Blad("pusty wpis.");
        if (w.Typ is not ("jpk" or "zus" or "pit") || string.IsNullOrWhiteSpace(w.Formularz)
            || w.Okres is null || !WzorOkresu().IsMatch(w.Okres) || (w.Typ == "pit") != (w.Okres.Length == 4))
            throw Blad("podaj rodzaj deklaracji i okres.");
        if (w.Status is not ("wyslana" or "przyjeta" or "odrzucona"))
            throw Blad("status: wyslana, przyjeta albo odrzucona.");
        if (w.CelZlozenia is not (1 or 2))
            throw Blad("cel złożenia: 1 albo 2 (korekta).");
        var data = w.DataWyslania?.Trim() ?? "";
        if (data.Length > 0 && (!WzorDaty().IsMatch(data)
            || !DateTimeOffset.TryParse(data, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out _)))
            throw Blad("data wysłania: RRRR-MM-DD albo RRRR-MM-DDTGG:MM:SS.");
        if (data.Length > 0 && string.CompareOrdinal(data[..10], JpkV7Builder.CzasPolski().ToString("yyyy-MM-dd")) > 0)
            throw Blad("data wysłania jest z przyszłości.");
        var numer = Tekst(w.NumerReferencyjny);
        var upo = Dokument(w.Upo, "UPO", Blad);
        var xml = Dokument(w.Xml, "plik XML", Blad);
        if (data.Length == 0 && numer is null && upo is null)
            throw Blad("brak daty, numeru i UPO — nic nie potwierdza wysłania.");
        return new Wysylka
        {
            Typ = w.Typ, Formularz = w.Formularz.Trim(), Okres = w.Okres, CelZlozenia = w.CelZlozenia,
            Status = w.Status, Zrodlo = zrodlo, DataWyslania = data, NumerReferencyjny = numer,
            KodStatusu = w.KodStatusu, Opis = Tekst(w.Opis), Kwota = w.Kwota, Upo = upo, Xml = xml,
        };
    }

    private static string? Tekst(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    private static string? Dokument(string? tresc, string nazwa, Func<string, ImportException> blad)
    {
        if (string.IsNullOrWhiteSpace(tresc)) return null;
        var t = tresc.Trim().TrimStart('\uFEFF');
        try
        {
            _ = XDocument.Parse(t);
            return t;
        }
        catch (XmlException)
        {
            throw blad($"{nazwa} nie jest poprawnym XML.");
        }
    }
}

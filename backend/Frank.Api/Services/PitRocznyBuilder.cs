using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Frank.Api.Services;

public sealed class PitRocznyException(string message) : Exception(message);

public static partial class PitRocznyBuilder
{
    public sealed record Wzor(
        string Formularz, int Rok, int Wariant, string KodSystemowy, string KodPodatku, string Zobowiazanie,
        string Wersja, string Przestrzen, string PlikXsd, ZalacznikWzor PitO, ZalacznikWzor OrdZu);

    public sealed record ZalacznikWzor(
        string Kod, int Wariant, string KodSystemowy, string Wersja, string Przestrzen, string Element, string PlikXsd);

    public sealed record Osoba(string Nip, string Imie, string Nazwisko, string DataUrodzenia, string KodUrzedu);

    public sealed record Adres(
        string? Wojewodztwo, string? Powiat, string? Gmina, string? Ulica, string? NrDomu, string? NrLokalu,
        string? Miejscowosc, string? KodPocztowy);

    public sealed record Obdarowany(string Nazwa, string Identyfikator, string Kraj, decimal Kwota);

    public sealed record ZalacznikPitO(Dictionary<string, JsonElement> Pola, List<Obdarowany>? Darowizny, List<string>? Dzieci);

    public sealed record Zeznanie(
        Osoba Osoba, Adres Adres, Dictionary<string, JsonElement> Pola, ZalacznikPitO? PitO = null,
        int CelZlozenia = 1, string? Uzasadnienie = null);

    public static readonly IReadOnlyList<Wzor> Wzory =
    [
        new("PIT-28", 2026, 28, "PIT-28 (28)", "PPE", "Z", "1-1E",
            "http://crd.gov.pl/wzor/2026/09/14/14369/", "pit28_14369.xsd",
            new("PIT/O", 31, "PPE/OD (31)", "1-0E",
                "http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2026/08/24/eD/PITO28/", "Zalacznik_PIT_O", "PIT_O(31)_Z28_v1-0E.xsd"),
            new("ORD-ZU", 3, "ORD-ZU (3)", "12-0E",
                "http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2026/08/28/eD/ORDZU/", "Zalacznik_ORD-ZU", "ORD-ZU(3)_v12-0E.xsd")),
    ];

    private static readonly XNamespace Xsd = "http://www.w3.org/2001/XMLSchema";
    private static readonly XNamespace Etd = "http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2022/09/13/eD/DefinicjeTypy/";
    private static readonly ConcurrentDictionary<string, List<string>> Kolejnosci = new();

    [GeneratedRegex(@"^\d{2}-\d{3}$")]
    private static partial Regex WzorKodu();

    public static Wzor ZnajdzWzor(string formularz, int rok) =>
        Wzory.FirstOrDefault(w => w.Formularz == formularz && w.Rok == rok)
        ?? throw new PitRocznyException(
            $"Frank nie ma wzoru {formularz} za {rok} rok. Plik powstanie dopiero po dodaniu schematu, który Ministerstwo Finansów ogłosi dla tego roku.");

    public static string Zbuduj(Wzor wzor, Zeznanie z, string schemasDir)
    {
        var braki = Braki(z);
        if (braki.Count > 0) throw new PitRocznyException($"Uzupełnij dane zeznania: {string.Join(", ", braki)}.");
        var bledy = Kontrola(z.Pola);
        if (bledy.Count > 0) throw new PitRocznyException($"Kwoty zeznania są niespójne: {string.Join(" ", bledy)}");

        XNamespace ns = wzor.Przestrzen;
        var naglowek = new XElement(ns + "Naglowek",
            new XElement(ns + "KodFormularza",
                new XAttribute("kodSystemowy", wzor.KodSystemowy),
                new XAttribute("kodPodatku", wzor.KodPodatku),
                new XAttribute("rodzajZobowiazania", wzor.Zobowiazanie),
                new XAttribute("wersjaSchemy", wzor.Wersja),
                wzor.Formularz),
            new XElement(ns + "WariantFormularza", wzor.Wariant),
            new XElement(ns + "CelZlozenia", new XAttribute("poz", "P_6"), z.CelZlozenia),
            new XElement(ns + "Rok", wzor.Rok),
            new XElement(ns + "KodUrzedu", z.Osoba.KodUrzedu.Trim()));

        var adres = z.Adres;
        var podmiot = new XElement(ns + "Podmiot1", new XAttribute("rola", "Podatnik"),
            new XElement(ns + "OsobaFizyczna",
                new XElement(ns + "NIP", Cyfry(z.Osoba.Nip)),
                new XElement(ns + "ImiePierwsze", PierwszeImie(z.Osoba.Imie)),
                new XElement(ns + "Nazwisko", Wielkie(z.Osoba.Nazwisko)),
                new XElement(ns + "DataUrodzenia", new XAttribute("poz", "P_10"), z.Osoba.DataUrodzenia)),
            new XElement(ns + "AdresZamieszkania", new XAttribute("rodzajAdresu", "RAD"),
                new XElement(ns + "AdresPol",
                    new XElement(ns + "KodKraju", "PL"),
                    new XElement(ns + "Wojewodztwo", Wielkie(adres.Wojewodztwo)),
                    new XElement(ns + "Powiat", Wielkie(adres.Powiat)),
                    new XElement(ns + "Gmina", Wielkie(adres.Gmina)),
                    Opcja(ns + "Ulica", adres.Ulica),
                    new XElement(ns + "NrDomu", Wielkie(adres.NrDomu)),
                    Opcja(ns + "NrLokalu", adres.NrLokalu),
                    new XElement(ns + "Miejscowosc", Wielkie(adres.Miejscowosc)),
                    new XElement(ns + "KodPocztowy", adres.KodPocztowy!.Trim()))));

        var root = new XElement(ns + "Deklaracja",
            naglowek,
            podmiot,
            new XElement(ns + "PozycjeSzczegolowe", Pozycje(ns, z.Pola, Kolejnosc(schemasDir, wzor.PlikXsd))),
            new XElement(ns + "Pouczenia", 1));

        var zalaczniki = new List<XElement>();
        if (z.PitO is not null) zalaczniki.Add(PitO(wzor.PitO, z.Osoba, z.PitO, schemasDir));
        if (!string.IsNullOrWhiteSpace(z.Uzasadnienie)) zalaczniki.Add(OrdZu(wzor.OrdZu, z.Uzasadnienie.Trim()));
        if (zalaczniki.Count > 0) root.Add(new XElement(ns + "Zalaczniki", zalaczniki));

        var sb = new StringBuilder();
        using (var w = XmlWriter.Create(new Utf8Writer(sb), new XmlWriterSettings { Indent = true, Encoding = new UTF8Encoding(false) }))
            new XDocument(new XDeclaration("1.0", "UTF-8", null), root).Save(w);
        return sb.ToString();
    }

    public static XsdWalidator.Wynik Waliduj(Wzor wzor, string xml, string schemasDir) =>
        XsdWalidator.Waliduj(xml, wzor.PlikXsd, schemasDir);

    public static List<string> Braki(Zeznanie z)
    {
        var braki = new List<string>();
        void Sprawdz(bool ok, string nazwa) { if (!ok) braki.Add(nazwa); }
        Sprawdz(Cyfry(z.Osoba.Nip).Length == 10, "NIP firmy");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Osoba.Imie), "imię");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Osoba.Nazwisko), "nazwisko");
        Sprawdz(DateOnly.TryParseExact(z.Osoba.DataUrodzenia, "yyyy-MM-dd", out _), "data urodzenia");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Osoba.KodUrzedu), "urząd skarbowy");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Adres.Wojewodztwo), "województwo");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Adres.Powiat), "powiat");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Adres.Gmina), "gmina");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Adres.NrDomu), "numer domu");
        Sprawdz(!string.IsNullOrWhiteSpace(z.Adres.Miejscowosc), "miejscowość");
        Sprawdz(WzorKodu().IsMatch(z.Adres.KodPocztowy?.Trim() ?? ""), "kod pocztowy (00-000)");
        if (z.Pola.TryGetValue("P_7", out var p7) && Liczba(p7) == 2)
            Sprawdz(!string.IsNullOrWhiteSpace(z.Uzasadnienie), "uzasadnienie korekty");
        if (z.CelZlozenia == 2) Sprawdz(z.Pola.ContainsKey("P_7"), "rodzaj korekty");
        return braki;
    }

    public static List<string> Kontrola(Dictionary<string, JsonElement> pola)
    {
        decimal P(int nr) => pola.TryGetValue($"P_{nr}", out var v) ? Liczba(v) : 0m;
        decimal Suma(int od, int ile) => Enumerable.Range(od, ile).Sum(P);
        var bledy = new List<string>();
        void Rowne(decimal a, decimal b, string opis)
        {
            if (a != b) bledy.Add($"{opis}: {Tekst(a)} zamiast {Tekst(b)}.");
        }
        Rowne(P(35), Suma(26, 9), "P_35");
        Rowne(P(63), Suma(51, 12), "P_63");
        Rowne(P(63), P(35) + P(48) + P(50), "P_63");
        Rowne(P(144), Suma(131, 12), "P_144");
        Rowne(P(144), P(63) - Suma(108, 12) - Suma(121, 9), "P_144");
        decimal[] stawki = [0.02m, 0.03m, 0.055m, 0.085m, 0.085m, 0.10m, 0.12m, 0.125m, 0.125m, 0.14m, 0.15m, 0.17m];
        for (var i = 0; i < stawki.Length; i++)
            Rowne(P(211 + i), Zaokr(P(196 + i) * stawki[i], 2), $"P_{211 + i}");
        Rowne(P(224), Suma(211, 12), "P_224");
        Rowne(P(228), P(224) + P(225), "P_228");
        Rowne(P(230), P(228), "P_230");
        Rowne(P(232), Zaokr(P(230), 0), "P_232");
        Rowne(P(237) - P(238), P(232) - P(236), "P_237/P_238");
        return bledy;
    }

    private static XElement PitO(ZalacznikWzor w, Osoba osoba, ZalacznikPitO dane, string schemasDir)
    {
        XNamespace ns = w.Przestrzen;
        var kolejnosc = Kolejnosc(schemasDir, w.PlikXsd);
        var pozycje = new XElement(ns + "PozycjeSzczegolowe");
        var obdarowani = (dane.Darowizny ?? []).Select(d => new XElement(ns + "P_D", new XAttribute("typ", "G"),
            new XElement(ns + "P_D1", d.Nazwa.Trim()),
            new XElement(ns + "P_D2", d.Identyfikator.Trim()),
            new XElement(ns + "P_D4", d.Kraj.Trim()),
            new XElement(ns + "P_D5", Tekst(d.Kwota)))).ToList();
        var dzieci = (dane.Dzieci ?? []).Select(p => new XElement(ns + "P_E", new XAttribute("typ", "G"),
            new XElement(ns + "P_E1", Cyfry(p)),
            new XElement(ns + "P_E9", 1))).ToList();
        SprawdzNazwy(dane.Pola, kolejnosc);
        foreach (var nazwa in kolejnosc)
        {
            if (nazwa == "P_D") pozycje.Add(obdarowani);
            else if (nazwa == "P_E") pozycje.Add(dzieci);
            else if (dane.Pola.TryGetValue(nazwa, out var v)) pozycje.Add(new XElement(ns + nazwa, Wartosc(v)));
        }
        return new XElement(ns + w.Element,
            NaglowekZalacznika(ns, w),
            new XElement(ns + "Podmiot1", new XAttribute("rola", "Podatnik"),
                new XElement(Etd + "NIP", Cyfry(osoba.Nip)),
                new XElement(Etd + "ImiePierwsze", PierwszeImie(osoba.Imie)),
                new XElement(Etd + "Nazwisko", Wielkie(osoba.Nazwisko)),
                new XElement(Etd + "DataUrodzenia", osoba.DataUrodzenia)),
            pozycje);
    }

    private static XElement OrdZu(ZalacznikWzor w, string uzasadnienie)
    {
        XNamespace ns = w.Przestrzen;
        return new XElement(ns + w.Element,
            NaglowekZalacznika(ns, w),
            new XElement(ns + "PozycjeSzczegolowe", new XElement(ns + "P_13", uzasadnienie)));
    }

    private static XElement NaglowekZalacznika(XNamespace ns, ZalacznikWzor w) =>
        new(ns + "Naglowek",
            new XElement(ns + "KodFormularza",
                new XAttribute("kodSystemowy", w.KodSystemowy), new XAttribute("wersjaSchemy", w.Wersja), w.Kod),
            new XElement(ns + "WariantFormularza", w.Wariant));

    private static IEnumerable<XElement> Pozycje(XNamespace ns, Dictionary<string, JsonElement> pola, List<string> kolejnosc)
    {
        SprawdzNazwy(pola, kolejnosc);
        return kolejnosc.Where(pola.ContainsKey).Select(n => new XElement(ns + n, Wartosc(pola[n]))).ToList();
    }

    private static void SprawdzNazwy(Dictionary<string, JsonElement> pola, List<string> kolejnosc)
    {
        var obce = pola.Keys.Where(k => !kolejnosc.Contains(k)).ToList();
        if (obce.Count > 0) throw new PitRocznyException($"Pola spoza wzoru: {string.Join(", ", obce)}.");
    }

    private static List<string> Kolejnosc(string schemasDir, string plik) =>
        Kolejnosci.GetOrAdd(Path.Combine(schemasDir, plik), sciezka =>
        {
            if (!File.Exists(sciezka)) throw new PitRocznyException($"Brak pliku XSD {plik} w backendzie.");
            return XDocument.Load(sciezka).Descendants(Xsd + "element")
                .First(e => (string?)e.Attribute("name") == "PozycjeSzczegolowe")
                .Descendants(Xsd + "element")
                .Select(e => (string?)e.Attribute("name"))
                .Where(n => n is not null && n.StartsWith("P_", StringComparison.Ordinal))
                .Select(n => n!).ToList();
        });

    private static string Wartosc(JsonElement v) => v.ValueKind switch
    {
        JsonValueKind.Number => Tekst(v.GetDecimal()),
        JsonValueKind.String => v.GetString()!.Trim(),
        _ => throw new PitRocznyException("Pole zeznania ma nieznany typ wartości."),
    };

    private static decimal Liczba(JsonElement v) => v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : 0m;

    private static decimal Zaokr(decimal v, int miejsca) => Math.Round(v, miejsca, MidpointRounding.AwayFromZero);

    private static string Tekst(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture);

    private static string Cyfry(string? s) => new((s ?? "").Where(char.IsAsciiDigit).ToArray());

    private static string PierwszeImie(string s) =>
        Wielkie(s).Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? "";

    private static string Wielkie(string? s) => (s ?? "").Trim().ToUpper(CultureInfo.GetCultureInfo("pl-PL"));

    private static XElement? Opcja(XName nazwa, string? wartosc) =>
        string.IsNullOrWhiteSpace(wartosc) ? null : new XElement(nazwa, Wielkie(wartosc));

    private sealed class Utf8Writer(StringBuilder sb) : StringWriter(sb, CultureInfo.InvariantCulture)
    {
        public override Encoding Encoding => new UTF8Encoding(false);
    }
}

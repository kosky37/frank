using System.Globalization;
using System.Text;
using System.Xml;
using System.Xml.Schema;

namespace Frank.Api.Services;

// Eksport ZUS DRA do pliku KEDU 5.7 (namespace http://www.zus.pl/2026/KEDU_5_7)
// wg „Specyfikacji wejścia-wyjścia" v2.27 i Załącznika 1 (ZUS BIP).
// Plik importujesz w Płatniku (Dokumenty wprowadzone → Importuj dokumenty)
// albo w ePłatniku (Dokumenty ubezpieczeniowe → Import KEDU), tam podpisujesz
// Profilem Zaufanym / kwalifikowanym i wysyłasz. ZUS nie udostępnia API
// do wysyłki bez podpisu — bezpośrednia wysyłka EWD wymaga XAdES.
public static class ZusKeduBuilder
{
    public const string NsKedu = "http://www.zus.pl/2026/KEDU_5_7";

    public sealed record Platnik(
        string Nip, string? Regon, string NazwaSkrocona,
        string? Nazwisko, string? Imie,
        string? Pesel = null);

    public sealed record Fundusze(
        decimal Emerytalne, decimal Rentowe, decimal Chorobowe, decimal Wypadkowe,
        decimal Zdrowotna, decimal Fp);

    public sealed record Dochod(
        string FormaOpodatkowania, // skala | liniowy | ryczalt
        decimal DochodPoprzedniMiesiac, decimal PodstawaZdrowotna,
        decimal PrzychodYtd);

    public sealed record Roczne(int Rok, decimal Kwota, decimal Podstawa, decimal Skladka, decimal SumaNaleznych)
    {
        public decimal Doplata => Math.Max(0, R(Skladka - SumaNaleznych));
        public decimal Zwrot => Math.Max(0, R(SumaNaleznych - Skladka));
    }

    public sealed record Wakacje(bool ChorobowePlatne);

    public sealed record Dane(
        string Okres, // RRRR-MM
        Platnik Platnik,
        Fundusze Skladki,
        string KodTytulu, // "05 40" | "05 90" | "01 10" | "05 10" | ...
        decimal PodstawaEmerytalnaRentowa, decimal PodstawaChorobowa,
        decimal PodstawaWypadkowa, decimal PodstawaZdrowotna,
        decimal StopaWypadkowa,
        Dochod? DochodInfo,
        Roczne? Roczne = null,
        string? DataWypelnienia = null,
        Wakacje? Wakacje = null);

    public static string Zbuduj(Dane d)
    {
        var (rok, mies) = RozbijOkres(d.Okres);
        var nip = Cyfry(d.Platnik.Nip);
        if (nip.Length != 10) throw new ArgumentException("NIP płatnika musi mieć 10 cyfr.");
        var kod4 = new string([.. d.KodTytulu.Where(char.IsDigit)]);
        if (kod4.Length != 4) throw new ArgumentException("Kod tytułu: np. „05 40”.");
        var f = d.Skladki;
        var emer = R(f.Emerytalne); var rent = R(f.Rentowe);
        var chor = R(f.Chorobowe); var wyp = R(f.Wypadkowe);
        var zdr = R(f.Zdrowotna); var fp = R(f.Fp);
        var wakacje = d.Wakacje is not null;
        var chorPlatne = wakacje && d.Wakacje!.ChorobowePlatne ? chor : 0;
        if (wakacje) SprawdzWakacje(d, kod4, R(emer + rent + wyp));
        if (wakacje) fp = 0;
        var spoleczne = wakacje ? chorPlatne : R(emer + rent + chor + wyp);
        var zdrRazem = R(zdr + (d.Roczne?.Doplata ?? 0));
        var razem = R(spoleczne + zdrRazem + fp);

        var sb = new StringBuilder();
        sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        sb.Append($"<KEDU xmlns=\"{NsKedu}\" wersja_schematu=\"1\">\n");
        sb.Append("  <naglowek.KEDU>\n    <program>\n");
        sb.Append("      <producent>Frank-JDG</producent>\n      <symbol>FRANK</symbol>\n      <wersja>1.0</wersja>\n");
        sb.Append("    </program>\n  </naglowek.KEDU>\n");
        sb.Append("  <ZUSDRA id_dokumentu=\"1\">\n");
        // I. Dane organizacyjne
        sb.Append("    <I>\n");
        sb.Append("      <p1>6</p1>\n");
        sb.Append($"      <p2><p1>01</p1><p2>{rok}-{mies}</p2></p2>\n");
        sb.Append("    </I>\n");
        BlokII(sb, d.Platnik, nip);
        // III. Inne informacje
        sb.Append("    <III>\n      <p1>1</p1>\n");
        sb.Append($"      <p3>{d.StopaWypadkowa.ToString("0.00", CultureInfo.InvariantCulture)}</p3>\n");
        sb.Append("    </III>\n");
        // IV. Składki społeczne (JDG sam za siebie: kolumna „ubezpieczony”)
        var er = R(emer + rent);
        sb.Append("    <IV>\n");
        Kw(sb, "p1", emer); Kw(sb, "p2", rent); Kw(sb, "p3", er);
        if (wakacje) { Kw(sb, "p10", emer); Kw(sb, "p11", rent); Kw(sb, "p12", er); }
        else { Kw(sb, "p4", emer); Kw(sb, "p5", rent); Kw(sb, "p6", er); }
        Kw(sb, "p19", chor); Kw(sb, "p20", wyp); Kw(sb, "p21", R(chor + wyp));
        if (wakacje)
        {
            var chorBudzet = R(chor - chorPlatne);
            Kw(sb, "p22", chorPlatne); Kw(sb, "p23", 0); Kw(sb, "p24", chorPlatne);
            Kw(sb, "p28", chorBudzet); Kw(sb, "p29", wyp); Kw(sb, "p30", R(chorBudzet + wyp));
        }
        else { Kw(sb, "p22", chor); Kw(sb, "p23", wyp); Kw(sb, "p24", R(chor + wyp)); }
        Kw(sb, "p37", spoleczne);
        sb.Append("    </IV>\n");
        // VI. Zdrowotna
        sb.Append("    <VI>\n");
        Kw(sb, "p2", zdrRazem); Kw(sb, "p5", zdrRazem); Kw(sb, "p7", zdrRazem);
        sb.Append("    </VI>\n");
        // VII. FP/FS
        sb.Append("    <VII>\n");
        Kw(sb, "p1", fp); Kw(sb, "p3", fp);
        sb.Append("    </VII>\n");
        // IX. Do zwrotu/zapłaty
        sb.Append("    <IX>\n");
        Kw(sb, "p1", 0); Kw(sb, "p2", razem);
        sb.Append("    </IX>\n");
        // X. Deklaracja dochodu
        sb.Append("    <X>\n");
        if (!wakacje) sb.Append($"      <p1><p1>{kod4}</p1><p2>0</p2><p3>0</p3></p1>\n");
        Kw(sb, "p2", wakacje ? 0 : d.PodstawaEmerytalnaRentowa);
        Kw(sb, "p3", wakacje ? 0 : d.PodstawaChorobowa);
        Kw(sb, "p4", wakacje ? 0 : d.PodstawaWypadkowa);
        Kw(sb, "p5", wakacje ? 0 : d.PodstawaZdrowotna);
        sb.Append("    </X>\n");
        // XI. Forma opodatkowania (zdrowotna)
        if (!wakacje && d.DochodInfo is { } di)
        {
            sb.Append("    <XI>\n");
            DochodZdrowotnej(sb, di, zdr);
            sb.Append("    </XI>\n");
        }
        if (d.Roczne is { } r)
        {
            var pole = d.DochodInfo?.FormaOpodatkowania switch { "ryczalt" => 21, "liniowy" => 13, _ => 4 };
            sb.Append($"    <XII>\n      <p1>{r.Rok}</p1>\n");
            B(sb, "p2", false); B(sb, "p3", false);
            B(sb, $"p{pole}", true); Kw(sb, $"p{pole + 1}", r.Kwota);
            var dalej = pole == 21 ? 23 : pole == 13 ? 16 : 8;
            foreach (var kwota in new[] { r.Podstawa, r.Skladka, r.SumaNaleznych, r.Doplata, r.Zwrot })
                Kw(sb, $"p{dalej++}", kwota);
            Kw(sb, "p28", r.Doplata); Kw(sb, "p29", r.Zwrot);
            sb.Append("    </XII>\n");
        }
        if (!string.IsNullOrEmpty(d.DataWypelnienia))
            sb.Append($"    <XIII>\n      <p1>{d.DataWypelnienia}</p1>\n    </XIII>\n");
        sb.Append("  </ZUSDRA>\n");
        if (wakacje) RaportRca(sb, d, $"{rok}-{mies}", nip, kod4, chorPlatne);
        sb.Append("</KEDU>");
        return sb.ToString();
    }

    public static string? KodWakacji(string? kodTytulu) => Cyfry(kodTytulu) is { Length: 4 } k ? k[..3] switch
    {
        "051" => "0514",
        "057" => "0574",
        "059" => "0594",
        _ => null,
    } : null;

    private static void SprawdzWakacje(Dane d, string kod4, decimal zwolnione)
    {
        if (KodWakacji(kod4) is null)
            throw new ArgumentException("Wakacje składkowe: kod tytułu musi być z grupy 05 1x, 05 7x albo 05 9x.");
        if (zwolnione <= 0 || d.PodstawaEmerytalnaRentowa <= 0)
            throw new ArgumentException("Wakacje składkowe: wpisz podstawę i składki społeczne, z których ZUS Cię zwolnił.");
        if (d.Roczne is not null)
            throw new ArgumentException("Wakacje składkowe w kwietniu z rocznym rozliczeniem zdrowotnej: przygotuj ten miesiąc w ePłatniku.");
        if (string.IsNullOrWhiteSpace(d.Platnik.Imie) || string.IsNullOrWhiteSpace(d.Platnik.Nazwisko) || Cyfry(d.Platnik.Pesel).Length == 0)
            throw new ArgumentException("Wakacje składkowe: raport RCA wymaga imienia, nazwiska i PESEL.");
    }

    private static void RaportRca(StringBuilder sb, Dane d, string okres, string nip, string kod4, decimal chorPlatne)
    {
        var f = d.Skladki;
        decimal[] nic = [0, 0, 0, 0];
        var chorBudzet = R(R(f.Chorobowe) - chorPlatne);
        sb.Append($"  <ZUSRCA id_dokumentu=\"2\">\n    <I>\n      <p1><p1>01</p1><p2>{okres}</p2></p1>\n    </I>\n");
        BlokII(sb, d.Platnik, nip);
        BlokRca(sb, 1, d.Platnik, kod4, [0, chorPlatne > 0 ? d.PodstawaChorobowa : 0, 0],
            [0, 0, chorPlatne, 0], nic, d.PodstawaZdrowotna, R(f.Zdrowotna), d.DochodInfo);
        BlokRca(sb, 2, d.Platnik, KodWakacji(kod4)!,
            [d.PodstawaEmerytalnaRentowa, chorBudzet > 0 ? d.PodstawaChorobowa : 0, d.PodstawaWypadkowa],
            nic, [f.Emerytalne, f.Rentowe, chorBudzet, f.Wypadkowe], 0, 0, null);
        if (!string.IsNullOrEmpty(d.DataWypelnienia))
            sb.Append($"    <IV>\n      <p1>{d.DataWypelnienia}</p1>\n    </IV>\n");
        sb.Append("  </ZUSRCA>\n");
    }

    private static void BlokRca(StringBuilder sb, int id, Platnik p, string kod, decimal[] podstawy, decimal[] ubezpieczony,
        decimal[] budzet, decimal podstawaZdrowotna, decimal zdrowotna, Dochod? dochod)
    {
        sb.Append($"    <III id_bloku=\"{id}\">\n    <A>\n");
        sb.Append($"      <p1>{E(Skroc(p.Nazwisko, 31))}</p1>\n      <p2>{E(Skroc(p.Imie, 22))}</p2>\n");
        sb.Append($"      <p3>P</p3>\n      <p4>{Cyfry(p.Pesel)}</p4>\n    </A>\n    <B>\n");
        sb.Append($"      <p1><p1>{kod}</p1><p2>0</p2><p3>0</p3></p1>\n");
        decimal[] kwoty = [.. podstawy, .. ubezpieczony, 0, 0, 0, 0, .. budzet];
        for (var i = 0; i < kwoty.Length; i++) Kw(sb, $"p{i + 4}", kwoty[i]);
        for (var i = 23; i <= 28; i++) Kw(sb, $"p{i}", 0);
        Kw(sb, "p29", ubezpieczony.Sum(R) + budzet.Sum(R));
        sb.Append("    </B>\n    <C>\n");
        Kw(sb, "p1", podstawaZdrowotna); Kw(sb, "p2", 0); Kw(sb, "p3", 0); Kw(sb, "p4", zdrowotna); Kw(sb, "p5", 0);
        sb.Append("    </C>\n    <D>\n");
        for (var i = 1; i <= 4; i++) Kw(sb, $"p{i}", 0);
        sb.Append("    </D>\n");
        if (dochod is not null)
        {
            sb.Append("    <E>\n");
            DochodZdrowotnej(sb, dochod, zdrowotna);
            sb.Append("    </E>\n");
        }
        sb.Append("    </III>\n");
    }

    private static void BlokII(StringBuilder sb, Platnik platnik, string nip)
    {
        sb.Append("    <II>\n");
        sb.Append($"      <p1>{nip}</p1>\n");
        var regon = Cyfry(platnik.Regon ?? "");
        if (regon is { Length: 9 } or { Length: 14 }) sb.Append($"      <p2>{regon}</p2>\n");
        var pesel = Cyfry(platnik.Pesel);
        if (pesel.Length > 0 && !PeselPoprawny(pesel)) throw new ArgumentException("PESEL ma błędną cyfrę kontrolną.");
        if (pesel.Length > 0) sb.Append($"      <p3>{pesel}</p3>\n");
        sb.Append($"      <p6>{E(Skroc(platnik.NazwaSkrocona, 31))}</p6>\n");
        if (!string.IsNullOrWhiteSpace(platnik.Nazwisko))
            sb.Append($"      <p7>{E(Skroc(platnik.Nazwisko!, 31))}</p7>\n");
        if (!string.IsNullOrWhiteSpace(platnik.Imie))
            sb.Append($"      <p8>{E(Skroc(platnik.Imie!, 22))}</p8>\n");
        if (pesel.Length > 0) sb.Append($"      <p9>{DataUrodzenia(pesel):yyyy-MM-dd}</p9>\n");
        sb.Append("    </II>\n");
    }

    private static void DochodZdrowotnej(StringBuilder sb, Dochod di, decimal zdr)
    {
        switch (di.FormaOpodatkowania)
        {
            case "liniowy":
                B(sb, "p5", true); Kw(sb, "p6", di.DochodPoprzedniMiesiac);
                Kw(sb, "p7", di.PodstawaZdrowotna); Kw(sb, "p8", zdr); break;
            case "ryczalt":
                B(sb, "p12", true); Kw(sb, "p13", di.PrzychodYtd);
                B(sb, "p14", false);
                Kw(sb, "p16", di.PodstawaZdrowotna); Kw(sb, "p17", zdr); break;
            default:
                B(sb, "p1", true); Kw(sb, "p2", di.DochodPoprzedniMiesiac);
                Kw(sb, "p3", di.PodstawaZdrowotna); Kw(sb, "p4", zdr); break;
        }
    }

    /// Proponowany podział składki społecznej na fundusze wg stóp ustawowych
    /// (em. 19,52% / rent. 8% / chor. 2,45% dobrowolnie / wypad. 1,67%)
    /// od podstawy wg schematu. Do weryfikacji przed importem.
    public static Fundusze ProponujPodzial(decimal podstawa, bool chorobowe, decimal zdrowotna, decimal fp,
        decimal stopaWypadkowa = 1.67m)
    {
        if (podstawa <= 0) return new Fundusze(0, 0, 0, 0, R(zdrowotna), R(fp));
        return new Fundusze(
            R(podstawa * 0.1952m), R(podstawa * 0.08m),
            R(chorobowe ? podstawa * 0.0245m : 0m),
            R(podstawa * stopaWypadkowa / 100m),
            R(zdrowotna), R(fp));

        static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);
    }

    private static void Kw(StringBuilder sb, string p, decimal v) =>
        sb.Append($"      <{p}>{R(v).ToString("0.00", CultureInfo.InvariantCulture)}</{p}>\n");

    private static void B(StringBuilder sb, string p, bool v) =>
        sb.Append($"      <{p}>{(v ? "true" : "false")}</{p}>\n");

    private static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    private static (string Rok, string Mies) RozbijOkres(string okres)
    {
        var m = System.Text.RegularExpressions.Regex.Match(okres.Trim(), @"^(\d{4})-(\d{2})$");
        if (!m.Success) throw new ArgumentException("Okres RRRR-MM.");
        return (m.Groups[1].Value, m.Groups[2].Value);
    }

    private static readonly int[] StuleciaPesel = [1900, 2000, 2100, 2200, 1800];

    private static DateOnly DataUrodzenia(string pesel)
    {
        int L(int od) => int.Parse(pesel.AsSpan(od, 2));
        return new(StuleciaPesel[L(2) / 20] + L(0), L(2) % 20, L(4));
    }

    private static bool PeselPoprawny(string pesel)
    {
        if (pesel.Length != 11) return false;
        int[] wagi = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3, 1];
        if (wagi.Select((w, i) => w * (pesel[i] - '0')).Sum() % 10 != 0) return false;
        try { return DataUrodzenia(pesel).Year >= 1800; }
        catch (ArgumentOutOfRangeException) { return false; }
    }

    private static string Cyfry(string? s) => new([.. (s ?? "").Where(char.IsDigit)]);

    private static string Skroc(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? "-" : s.Trim().Length <= max ? s.Trim() : s.Trim()[..max];

    private static string E(string? s) => System.Security.SecurityElement.Escape(s ?? "") ?? "";

    public sealed record Walidacja(bool Ok, List<string> Bledy, bool Pominieta);

    public static Walidacja Waliduj(string xml, string schemasDir)
    {
        var w = XsdWalidator.Waliduj(xml, "kedu_5_7.xsd", schemasDir);
        return new Walidacja(w.Ok, w.Bledy, w.Pominieta);
    }
}

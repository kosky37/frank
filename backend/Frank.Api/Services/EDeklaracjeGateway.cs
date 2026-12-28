using System.Globalization;
using System.Net;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Frank.Api.Services;

public sealed class EDeklaracjeException(string message, bool niepewne = false) : Exception(message)
{
    public bool Niepewne { get; } = niepewne;
}

public sealed class EDeklaracjeGateway(IHttpClientFactory http, EDeklaracjeGateway.Ustawienia ustawienia)
{
    public sealed record Ustawienia(bool Testowa, TimeSpan Odstep, int Proby)
    {
        public static Ustawienia ZeSrodowiska(string? wartosc) =>
            new(string.Equals(wartosc?.Trim(), "test", StringComparison.OrdinalIgnoreCase), TimeSpan.FromSeconds(3), 15);
    }

    public sealed record Stan(int Kod, string Opis, string? Upo = null, string? NumerReferencyjny = null);

    public const string Produkcja = "https://bramka.e-deklaracje.mf.gov.pl/uslugi/dokumenty/";
    public const string Testy = "https://test-bramka.edeklaracje.gov.pl/uslugi/dokumenty/";

    private static readonly XNamespace Podpis = "http://e-deklaracje.mf.gov.pl/Repozytorium/Definicje/Podpis/";
    private static readonly XNamespace Bramka = "https://bramka.e-deklaracje.mf.gov.pl/xsd";
    private static readonly XNamespace Soap = "http://schemas.xmlsoap.org/soap/envelope/";

    public bool Testowa => ustawienia.Testowa;
    public string Adres => ustawienia.Testowa ? Testy : Produkcja;

    public static string DodajDaneAutoryzujace(string xml, decimal przychod)
    {
        if (przychod < 0) throw new ArgumentException("Przychód nie może być ujemny.");
        var doc = XDocument.Parse(xml, LoadOptions.PreserveWhitespace);
        var root = doc.Root!;
        var ns = root.Name.Namespace;
        var osoba = root.Element(ns + "Podmiot1")?.Element(ns + "OsobaFizyczna")
            ?? throw new ArgumentException("Zeznanie nie zawiera danych podatnika.");
        string Pole(string nazwa) => osoba.Element(ns + nazwa)?.Value
            ?? throw new ArgumentException($"Zeznanie nie zawiera pola {nazwa}.");
        root.Add(new XElement(Podpis + "DaneAutoryzujace",
            new XAttribute(XNamespace.Xmlns + "podp", Podpis),
            new XElement(Podpis + "NIP", Pole("NIP")),
            new XElement(Podpis + "ImiePierwsze", Pole("ImiePierwsze")),
            new XElement(Podpis + "Nazwisko", Pole("Nazwisko")),
            new XElement(Podpis + "DataUrodzenia", Pole("DataUrodzenia")),
            new XElement(Podpis + "Kwota", Math.Round(przychod, 2, MidpointRounding.AwayFromZero).ToString("0.00", CultureInfo.InvariantCulture))));
        return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + root.ToString(SaveOptions.DisableFormatting);
    }

    public async Task<Stan> Wyslij(string xml, CancellationToken ct = default)
    {
        var odp = await Wywolaj("sendUnsignDocument",
            new XElement(Bramka + "document", Convert.ToBase64String(Encoding.UTF8.GetBytes(xml))), true, ct);
        var stan = Czytaj(odp, true);
        if (stan.Kod is >= 300 and < 400 && !string.IsNullOrEmpty(stan.NumerReferencyjny)) return stan;
        if (stan.Kod is >= 100 and < 200 or >= 400)
            throw new EDeklaracjeException($"Bramka MF nie przyjęła zeznania (kod {stan.Kod}): {stan.Opis}");
        throw new EDeklaracjeException("Bramka MF odpowiedziała bez numeru dokumentu.", true);
    }

    public async Task<Stan> PobierzStan(string numer, CancellationToken ct = default)
    {
        var stan = Czytaj(await Wywolaj("requestUPO", new XElement(Bramka + "refId", numer), false, ct), false);
        if (stan.Kod < 200) throw new EDeklaracjeException($"Bramka MF nie podała stanu zeznania: {stan.Opis}");
        return stan.Kod == 200 && string.IsNullOrWhiteSpace(stan.Upo)
            ? new Stan(302, "Zeznanie przyjęte, urząd przygotowuje UPO.", null, numer)
            : stan with { NumerReferencyjny = numer };
    }

    public async Task<Stan?> CzekajNaWynik(string numer, CancellationToken ct = default)
    {
        Stan? ostatni = null;
        for (var i = 0; i < ustawienia.Proby; i++)
        {
            try
            {
                await Task.Delay(ustawienia.Odstep, ct);
                ostatni = await PobierzStan(numer, ct);
            }
            catch (EDeklaracjeException) { continue; }
            catch (OperationCanceledException) { return ostatni; }
            if (ostatni.Kod is 200 or >= 400) return ostatni;
        }
        return ostatni;
    }

    private async Task<XDocument> Wywolaj(string operacja, XElement tresc, bool wysylka, CancellationToken ct)
    {
        var koperta = new XDocument(new XElement(Soap + "Envelope", new XElement(Soap + "Body", new XElement(Bramka + operacja, tresc))));
        using var klient = http.CreateClient("edeklaracje");
        klient.Timeout = TimeSpan.FromSeconds(wysylka ? 90 : 30);
        using var zadanie = new HttpRequestMessage(HttpMethod.Post, Adres)
        {
            Content = new StringContent(koperta.ToString(SaveOptions.DisableFormatting), Encoding.UTF8, "text/xml"),
        };
        zadanie.Headers.Add("SOAPAction", $"\"urn:{operacja}\"");
        HttpStatusCode kod;
        string tekst;
        try
        {
            using var odp = await klient.SendAsync(zadanie, ct);
            kod = odp.StatusCode;
            tekst = await odp.Content.ReadAsStringAsync(ct);
        }
        catch (HttpRequestException e) when (e.HttpRequestError is HttpRequestError.NameResolutionError
            or HttpRequestError.ConnectionError or HttpRequestError.SecureConnectionError or HttpRequestError.ProxyTunnelError)
        {
            throw new EDeklaracjeException("Nie udało się połączyć z bramką MF. Spróbuj ponownie później.");
        }
        catch (Exception e) when (e is HttpRequestException or IOException || (e is OperationCanceledException && (wysylka || !ct.IsCancellationRequested)))
        {
            throw new EDeklaracjeException("Połączenie z bramką MF zostało przerwane.", true);
        }
        try
        {
            using var czytnik = XmlReader.Create(new StringReader(tekst),
                new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            var doc = XDocument.Load(czytnik);
            var blad = doc.Descendants().FirstOrDefault(x => x.Name.LocalName == "Fault");
            if (blad is null) return doc;
            var opis = blad.Descendants().FirstOrDefault(x => x.Name.LocalName is "faultstring" or "Text")?.Value;
            var kto = blad.Descendants().FirstOrDefault(x => x.Name.LocalName is "faultcode" or "Value")?.Value ?? "";
            throw new EDeklaracjeException($"Bramka MF odrzuciła zapytanie: {opis ?? "bez opisu"}",
                !kto.EndsWith("Client", StringComparison.Ordinal) && !kto.EndsWith("Sender", StringComparison.Ordinal));
        }
        catch (XmlException)
        {
            throw new EDeklaracjeException($"Bramka MF odpowiedziała błędem (HTTP {(int)kod}). Spróbuj ponownie później.", (int)kod is < 400 or >= 500);
        }
    }

    private static Stan Czytaj(XDocument doc, bool wysylka)
    {
        string? W(string nazwa) => doc.Descendants().FirstOrDefault(x => x.Name.LocalName == nazwa)?.Value.Trim();
        if (!int.TryParse(W("status"), out var kod))
            throw new EDeklaracjeException("Nieczytelna odpowiedź bramki MF.", wysylka);
        var upo = W("upo");
        return new Stan(kod, $"{W("statusOpis")} {Podpowiedz(kod)}".Trim(), string.IsNullOrEmpty(upo) ? null : upo, W("refId"));
    }

    private static string Podpowiedz(int kod) => kod switch
    {
        410 => "Korektę złóż w e-Urzędzie Skarbowym.",
        411 => "Urząd ma już zeznanie za ten rok. Sprawdź je w e-Urzędzie Skarbowym.",
        412 => "Sprawdź NIP, imię, nazwisko i datę urodzenia w Ustawieniach.",
        414 => "Sprawdź kwotę przychodu z poprzedniego zeznania oraz imię, nazwisko i datę urodzenia.",
        _ => "",
    };
}

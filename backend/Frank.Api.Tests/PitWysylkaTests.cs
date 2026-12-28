using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Xml.Linq;
using Frank.Api.Data;
using Frank.Api.Endpoints;
using Frank.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Frank.Api.Tests;

public sealed class PitWysylkaTests : IDisposable
{
    private const string Upo = "<ds:Signature xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\"><ds:Object><Potwierdzenie><NumerReferencyjny>ref1</NumerReferencyjny></Potwierdzenie></ds:Object></ds:Signature>";

    private readonly string _katalog = Directory.CreateTempSubdirectory("frank-pit").FullName;

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        Directory.Delete(_katalog, true);
    }

    private sealed class Bramka : HttpMessageHandler, IHttpClientFactory
    {
        public List<string> Wyslane { get; } = [];
        public List<string> Adresy { get; } = [];
        public Func<HttpResponseMessage> Przyjecie { get; set; } = () => Soap("sendUnsignDocument", 301, "W trakcie", "<ns:refId>ref1</ns:refId>");
        public Func<HttpResponseMessage> Wynik { get; set; } = () => Soap("requestUPO", 200, "Zakończone poprawnie", $"<ns:upo>{WebUtility.HtmlEncode(Upo)}</ns:upo>");

        public HttpClient CreateClient(string name) => new(this, false);

        public static HttpResponseMessage Tekst(string tresc, HttpStatusCode kod = HttpStatusCode.OK) =>
            new(kod) { Content = new StringContent(tresc, Encoding.UTF8, "text/xml") };

        public static HttpResponseMessage Soap(string operacja, int kod, string opis, string reszta = "") => Tekst(
            "<soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\"><soapenv:Body>" +
            $"<ns:{operacja}Response xmlns:ns=\"https://bramka.e-deklaracje.mf.gov.pl/xsd\">{reszta}<ns:status>{kod}</ns:status><ns:statusOpis>{opis}</ns:statusOpis></ns:{operacja}Response></soapenv:Body></soapenv:Envelope>");

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            Adresy.Add(req.RequestUri!.ToString());
            if (req.Headers.GetValues("SOAPAction").Single() == "\"urn:requestUPO\"") return Wynik();
            var doc = XDocument.Parse(await req.Content!.ReadAsStringAsync(ct));
            Wyslane.Add(Encoding.UTF8.GetString(Convert.FromBase64String(doc.Descendants().Single(x => x.Name.LocalName == "document").Value)));
            return Przyjecie();
        }
    }

    private sealed class Aplikacja(WebApplication app, HttpClient http) : IAsyncDisposable
    {
        public async Task<(HttpStatusCode Kod, JsonElement Tresc)> Wywolaj(HttpMethod m, string url, object? tresc = null)
        {
            using var req = new HttpRequestMessage(m, url) { Content = tresc is null ? null : JsonContent.Create(tresc) };
            using var res = await http.SendAsync(req);
            var tekst = await res.Content.ReadAsStringAsync();
            return (res.StatusCode, tekst.StartsWith('{') || tekst.StartsWith('[') ? JsonDocument.Parse(tekst).RootElement : default);
        }

        public async Task<List<JsonElement>> Wpisy() =>
            [.. (await Wywolaj(HttpMethod.Get, "/api/wysylki")).Tresc.EnumerateArray()];

        public async ValueTask DisposeAsync()
        {
            http.Dispose();
            await app.DisposeAsync();
        }
    }

    private async Task<Aplikacja> Uruchom(Bramka bramka, bool testowa = true)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={Path.Combine(_katalog, "pit.sqlite")}"));
        builder.Services.AddSingleton<IHttpClientFactory>(bramka);
        builder.Services.AddSingleton(new EDeklaracjeGateway.Ustawienia(testowa, TimeSpan.Zero, 2));
        builder.Services.AddScoped<EDeklaracjeGateway>();
        builder.Services.AddScoped<JpkGateway>();
        builder.Services.AddScoped<KsefClient>();
        var app = builder.Build();
        using (var z = app.Services.CreateScope())
        {
            var db = z.ServiceProvider.GetRequiredService<AppDbContext>();
            db.EnsureSeeded();
            var u = await db.Settings.FindAsync(1);
            if (u is null) db.Settings.Add(u = new() { Id = 1 });
            (u.FirmaNip, u.WlascicielImie, u.WlascicielNazwisko) = ("5250000000", "Żaneta Anna", "Testowa-Łąka");
            (u.WlascicielDataUrodzenia, u.KodUrzedu) = ("1990-05-17", "1435");
            await db.SaveChangesAsync();
        }
        WysylkiEndpoints.Map(app);
        PitEndpoints.Map(app);
        await app.StartAsync();
        return new(app, new HttpClient { BaseAddress = new Uri(app.Urls.First()) });
    }

    private static JsonObject Zadanie(int przyklad = 0, bool potwierdzam = true, decimal? przychod = 1234.5m)
    {
        var p = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "pit28-przyklady.json")))![przyklad]!;
        var korekta = p["pola"]!["P_7"] is not null;
        return new JsonObject
        {
            ["zeznanie"] = new JsonObject
            {
                ["formularz"] = "PIT-28", ["rok"] = 2026, ["pola"] = p["pola"]!.DeepClone(), ["pitO"] = p["pitO"]?.DeepClone(),
                ["adres"] = new JsonObject
                {
                    ["wojewodztwo"] = "mazowieckie", ["powiat"] = "Warszawa", ["gmina"] = "Warszawa", ["ulica"] = "Testowa",
                    ["nrDomu"] = "1A", ["miejscowosc"] = "Warszawa", ["kodPocztowy"] = "00-001",
                },
                ["celZlozenia"] = korekta ? 2 : 1, ["uzasadnienie"] = korekta ? "Poprawiono kwotę." : null,
            },
            ["przychod"] = przychod, ["potwierdzam"] = potwierdzam,
        };
    }

    [Fact]
    public async Task Wyslij_PodpisujeZapisujeUpoINiePozwalaPowtorzyc()
    {
        var bramka = new Bramka();
        await using var app = await Uruchom(bramka);
        var (kod, wpis) = await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie());
        Assert.Equal(HttpStatusCode.OK, kod);
        Assert.Equal("przyjeta", wpis.GetProperty("status").GetString());
        Assert.Equal("ref1", wpis.GetProperty("numerReferencyjny").GetString());
        Assert.True(wpis.GetProperty("maUpo").GetBoolean());
        Assert.StartsWith("BRAMKA TESTOWA", wpis.GetProperty("opis").GetString());
        Assert.All(bramka.Adresy, a => Assert.Equal(EDeklaracjeGateway.Testy, a));

        var root = XDocument.Parse(Assert.Single(bramka.Wyslane)).Root!;
        var dane = root.Elements().Last();
        Assert.Equal("DaneAutoryzujace", dane.Name.LocalName);
        Assert.Equal(["5250000000", "ŻANETA", "TESTOWA-ŁĄKA", "1990-05-17", "1234.50"], dane.Elements().Select(e => e.Value));
        Assert.Equal("ŻANETA", root.Descendants().First(e => e.Name.LocalName == "ImiePierwsze").Value);
        dane.Remove();
        var wal = PitRocznyBuilder.Waliduj(PitRocznyBuilder.ZnajdzWzor("PIT-28", 2026), root.ToString(), Path.Combine(AppContext.BaseDirectory, "Schemas"));
        Assert.True(wal.Ok && !wal.Pominieta);

        var id = wpis.GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.Conflict, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Kod);
        Assert.Equal(HttpStatusCode.Conflict, (await app.Wywolaj(HttpMethod.Delete, $"/api/wysylki/{id}")).Kod);
        Assert.Equal(HttpStatusCode.Conflict, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/potwierdzenie",
            new { formularz = "PIT-28", rok = 2026, dataWyslania = "2027-02-20" })).Kod);
        Assert.Single(bramka.Wyslane);

        Assert.Equal(HttpStatusCode.OK, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie(2))).Kod);
        Assert.Equal([1, 2], (await app.Wpisy()).Select(w => w.GetProperty("celZlozenia").GetInt32()).Order());
    }

    [Fact]
    public async Task Wyslij_BezZgodyPrzychoduAlboPrzedTerminem_NicNieWysyla()
    {
        var bramka = new Bramka();
        await using (var app = await Uruchom(bramka))
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie(potwierdzam: false))).Kod);
            Assert.Equal(HttpStatusCode.BadRequest, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie(przychod: null))).Kod);
            Assert.Equal(HttpStatusCode.BadRequest, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie(przychod: -1))).Kod);
            Assert.Empty(await app.Wpisy());
        }
        await using (var app = await Uruchom(bramka, false))
        {
            var zadanie = Zadanie();
            zadanie["zeznanie"]!["rok"] = 2099;
            Assert.Equal("ZA_WCZESNIE", (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", zadanie)).Tresc.GetProperty("code").GetString());
            Assert.Empty(await app.Wpisy());
        }
        Assert.Empty(bramka.Adresy);
        Assert.False(PitEndpoints.MoznaZlozyc(2026, new DateOnly(2027, 2, 14)));
        Assert.True(PitEndpoints.MoznaZlozyc(2026, new DateOnly(2027, 2, 15)));
    }

    [Fact]
    public async Task Wyslij_ZerwanePolaczenie_BlokujePonownaWysylke()
    {
        var bramka = new Bramka { Przyjecie = () => throw new HttpRequestException(HttpRequestError.ResponseEnded) };
        await using var app = await Uruchom(bramka);
        var (kod, blad) = await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie());
        Assert.Equal((HttpStatusCode.BadGateway, "NIEPEWNE"), (kod, blad.GetProperty("code").GetString()));
        var wpis = Assert.Single(await app.Wpisy());
        Assert.Equal("wyslana", wpis.GetProperty("status").GetString());
        var (kod2, blad2) = await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie());
        Assert.Equal((HttpStatusCode.Conflict, "W_TOKU"), (kod2, blad2.GetProperty("code").GetString()));
        Assert.Equal(HttpStatusCode.Conflict, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie(2))).Kod);
        Assert.Single(bramka.Wyslane);
        Assert.Equal(HttpStatusCode.NoContent, (await app.Wywolaj(HttpMethod.Delete, $"/api/wysylki/{wpis.GetProperty("id").GetString()}")).Kod);
        bramka.Przyjecie = new Bramka().Przyjecie;
        Assert.Equal(HttpStatusCode.OK, (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Kod);
    }

    [Fact]
    public async Task Wyslij_BrakPolaczenia_ZostawiaGotowyPlik()
    {
        var bramka = new Bramka { Przyjecie = () => throw new HttpRequestException(HttpRequestError.ConnectionError) };
        await using var app = await Uruchom(bramka);
        var (_, blad) = await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie());
        Assert.Equal("NIE_WYSLANO", blad.GetProperty("code").GetString());
        Assert.Equal("przygotowana", Assert.Single(await app.Wpisy()).GetProperty("status").GetString());
        bramka.Przyjecie = () => Bramka.Soap("sendUnsignDocument", 101, "Proszę o ponowne przesłanie dokumentu");
        Assert.Equal("NIE_WYSLANO", (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Tresc.GetProperty("code").GetString());
        bramka.Przyjecie = () => Bramka.Tekst("<html>", HttpStatusCode.ServiceUnavailable);
        Assert.Equal("NIEPEWNE", (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Tresc.GetProperty("code").GetString());
        Assert.Single(await app.Wpisy());
    }

    [Fact]
    public async Task Wyslij_Odrzucenie_MowiCoPoprawicIPozwalaWyslacPonownie()
    {
        var bramka = new Bramka { Wynik = () => Bramka.Soap("requestUPO", 414, "Błąd w danych autoryzujących") };
        await using var app = await Uruchom(bramka);
        var (kod, wpis) = await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie());
        Assert.Equal((HttpStatusCode.OK, "odrzucona"), (kod, wpis.GetProperty("status").GetString()));
        Assert.Contains("kwotę przychodu", wpis.GetProperty("opis").GetString());
        bramka.Wynik = new Bramka().Wynik;
        Assert.Equal("przyjeta", (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Tresc.GetProperty("status").GetString());
        Assert.Equal(2, bramka.Wyslane.Count);
    }

    [Fact]
    public async Task Odswiez_DociagaUpoGdyUrzadJeszczePrzetwarza()
    {
        var bramka = new Bramka { Wynik = () => Bramka.Soap("requestUPO", 200, "Pobierz UPO") };
        await using var app = await Uruchom(bramka);
        var wpis = (await app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())).Tresc;
        Assert.Equal(("wyslana", false), (wpis.GetProperty("status").GetString(), wpis.GetProperty("maUpo").GetBoolean()));
        bramka.Wynik = new Bramka().Wynik;
        var po = (await app.Wywolaj(HttpMethod.Post, $"/api/wysylki/{wpis.GetProperty("id").GetString()}/odswiez")).Tresc;
        Assert.Equal(("przyjeta", true), (po.GetProperty("status").GetString(), po.GetProperty("maUpo").GetBoolean()));
    }

    [Fact]
    public async Task Wyslij_PodwojneKlikniecie_WysylaRaz()
    {
        var bramka = new Bramka();
        await using var app = await Uruchom(bramka);
        var wyniki = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => app.Wywolaj(HttpMethod.Post, "/api/pit/roczny/wyslij", Zadanie())));
        Assert.Single(wyniki, w => w.Kod == HttpStatusCode.OK);
        Assert.Single(bramka.Wyslane);
        Assert.Single(await app.Wpisy());
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("", false)]
    [InlineData("prod", false)]
    [InlineData("test", true)]
    public void BramkaTestowa_TylkoNaWyrazneZyczenie(string? wartosc, bool testowa)
    {
        var bramka = new EDeklaracjeGateway(new Bramka(), EDeklaracjeGateway.Ustawienia.ZeSrodowiska(wartosc));
        Assert.Equal(testowa ? EDeklaracjeGateway.Testy : EDeklaracjeGateway.Produkcja, bramka.Adres);
    }
}

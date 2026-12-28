using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Text;
using System.Text.Json;
using System.Xml;
using System.Xml.Schema;
using Frank.Api.Data;
using Frank.Api.Endpoints;
using Frank.Api.Models;
using Frank.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Frank.Api.Tests;

public sealed class KsefCertyfikatTests : IDisposable
{
    private const string Haslo = "Tajne-Haslo-123";
    private const string Nip = "5260000005";
    private const string Challenge = "20261228-CR-461EA5B000-537A6BA15D-D7";
    private static readonly DateTimeOffset Teraz = DateTimeOffset.UtcNow;

    private readonly string _katalog = Path.Combine(Path.GetTempPath(), "frank-cert-" + Guid.NewGuid().ToString("N"));

    static KsefCertyfikatTests() =>
        CryptoConfig.AddAlgorithm(typeof(EcdsaSha256), "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256");

    public KsefCertyfikatTests() => Directory.CreateDirectory(_katalog);

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_katalog, true);
    }

    public sealed class EcdsaSha256 : SignatureDescription
    {
        public EcdsaSha256() => KeyAlgorithm = typeof(ECDsa).AssemblyQualifiedName;
        public override HashAlgorithm CreateDigest() => SHA256.Create();
        public override AsymmetricSignatureDeformatter CreateDeformatter(AsymmetricAlgorithm key) => new Weryfikator((ECDsa)key);

        private sealed class Weryfikator(ECDsa klucz) : AsymmetricSignatureDeformatter
        {
            public override void SetKey(AsymmetricAlgorithm key) { }
            public override void SetHashAlgorithm(string strName) { }
            public override bool VerifySignature(byte[] rgbHash, byte[] rgbSignature) =>
                klucz.VerifyHash(rgbHash, rgbSignature, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
    }

    private static (X509Certificate2 Cert, AsymmetricAlgorithm Klucz) Nowy(
        bool ec, int odDni = -1, int doDni = 700,
        X509KeyUsageFlags uzycie = X509KeyUsageFlags.DigitalSignature, int rsaBity = 2048)
    {
        var nazwa = new X500DistinguishedNameBuilder();
        nazwa.AddCommonName("Jan Żółć & Syn uwierzytelnianie");
        nazwa.Add("2.5.4.5", "TINPL-" + Nip, System.Formats.Asn1.UniversalTagNumber.PrintableString);
        nazwa.AddCountryOrRegion("PL");
        AsymmetricAlgorithm klucz = ec ? ECDsa.Create(ECCurve.NamedCurves.nistP256) : RSA.Create(rsaBity);
        var req = ec
            ? new CertificateRequest(nazwa.Build(), (ECDsa)klucz, HashAlgorithmName.SHA256)
            : new CertificateRequest(nazwa.Build(), (RSA)klucz, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        req.CertificateExtensions.Add(new X509KeyUsageExtension(uzycie, true));
        return (req.CreateSelfSigned(Teraz.AddDays(odDni), Teraz.AddDays(doDni)), klucz);
    }

    private static byte[] B(string s) => Encoding.ASCII.GetBytes(s);

    private static readonly PbeParameters Pbe = new(PbeEncryptionAlgorithm.Aes256Cbc, HashAlgorithmName.SHA256, 2000);

    private static CertyfikatKsef Zapisany(bool ec = true, int odDni = -1, int doDni = 700)
    {
        var (cert, klucz) = Nowy(ec, odDni, doDni);
        return new CertyfikatKsef
        {
            Certyfikat = Convert.ToBase64String(cert.RawData),
            Klucz = Convert.ToBase64String(klucz.ExportPkcs8PrivateKey()),
            Dodano = "2026-12-28T10:00:00+01:00",
        };
    }

    private static bool Zweryfikuj(string xml, X509Certificate2 cert)
    {
        var doc = new XmlDocument { PreserveWhitespace = true };
        doc.LoadXml(xml);
        var podpis = new SignedXml(doc);
        podpis.LoadXml((XmlElement)doc.GetElementsByTagName("Signature", SignedXml.XmlDsigNamespaceUrl)[0]!);
        return podpis.CheckSignature((AsymmetricAlgorithm?)cert.GetRSAPublicKey() ?? cert.GetECDsaPublicKey()!);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Podpis_XadesPoprawny_ZmianaTresciGoPsuje(bool ec)
    {
        var c = Zapisany(ec);
        using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
        var xml = KsefCertyfikat.PodpiszXades(KsefCertyfikat.ZadanieUwierzytelnienia(Challenge, Nip), c, Teraz);

        Assert.True(Zweryfikuj(xml, cert));
        Assert.False(Zweryfikuj(xml.Replace(Nip, "5260000001"), cert));
        Assert.False(Zweryfikuj(xml.Replace("<xades:SigningTime>2", "<xades:SigningTime>3"), cert));

        var doc = new XmlDocument();
        doc.LoadXml(xml);
        var ns = new XmlNamespaceManager(doc.NameTable);
        ns.AddNamespace("ds", SignedXml.XmlDsigNamespaceUrl);
        ns.AddNamespace("x", "http://uri.etsi.org/01903/v1.3.2#");
        ns.AddNamespace("a", "http://ksef.mf.gov.pl/auth/token/2.0");
        string T(string s) => doc.SelectSingleNode(s, ns)!.InnerText;
        Assert.Equal(Convert.ToBase64String(SHA256.HashData(cert.RawData)), T("//x:CertDigest/ds:DigestValue"));
        Assert.Equal(cert.Issuer, T("//x:IssuerSerial/ds:X509IssuerName"));
        Assert.Equal(c.Certyfikat, T("/a:AuthTokenRequest/ds:Signature/ds:KeyInfo/ds:X509Data/ds:X509Certificate"));
        Assert.Equal("#Signature", doc.SelectSingleNode("//x:QualifyingProperties/@Target", ns)!.Value);
        Assert.Equal("http://www.w3.org/2001/04/xmldsig-more#" + (ec ? "ecdsa-sha256" : "rsa-sha256"),
            doc.SelectSingleNode("//ds:SignatureMethod/@Algorithm", ns)!.Value);
        if (ec) Assert.Equal(64, Convert.FromBase64String(T("//ds:SignatureValue")).Length);
        Assert.DoesNotContain(c.Klucz, xml);
    }

    [Fact]
    public void Zadanie_ZgodneZeSchematemMf()
    {
        var bledy = new List<string>();
        var ust = new XmlReaderSettings { ValidationType = ValidationType.Schema };
        ust.Schemas.Add(null, Path.Combine(AppContext.BaseDirectory, "Dane", "authv2.xsd"));
        ust.ValidationEventHandler += (_, e) => bledy.Add(e.Message);
        ust.ValidationFlags |= XmlSchemaValidationFlags.ReportValidationWarnings;
        using var r = XmlReader.Create(new StringReader(KsefCertyfikat.ZadanieUwierzytelnienia(Challenge, Nip)), ust);
        while (r.Read()) { }
        Assert.Empty(bledy);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Wczytanie_WszystkieFormaty(bool ec)
    {
        var (cert, klucz) = Nowy(ec);
        var pem = B(cert.ExportCertificatePem());
        var zaszyfrowanyPem = B(klucz.ExportEncryptedPkcs8PrivateKeyPem(Haslo, Pbe));
        var warianty = new (byte[] Plik, byte[]? Klucz, string? Haslo)[]
        {
            (pem, zaszyfrowanyPem, Haslo),
            (pem, B(klucz.ExportPkcs8PrivateKeyPem()), null),
            (pem, B(ec ? ((ECDsa)klucz).ExportECPrivateKeyPem() : ((RSA)klucz).ExportRSAPrivateKeyPem()), null),
            ([.. pem, (byte)'\n', .. zaszyfrowanyPem], null, Haslo),
            (cert.RawData, klucz.ExportPkcs8PrivateKey(), null),
            (cert.RawData, klucz.ExportEncryptedPkcs8PrivateKey(Haslo, Pbe), Haslo),
            (B(Convert.ToBase64String(cert.RawData)), B(Convert.ToBase64String(klucz.ExportPkcs8PrivateKey())), ""),
            (cert.Export(X509ContentType.Pfx, Haslo), null, Haslo),
            (cert.ExportPkcs12(Pbe, Haslo), null, Haslo),
        };
        foreach (var (plik, k, h) in warianty)
        {
            var c = KsefCertyfikat.Wczytaj(plik, k, h, Teraz);
            Assert.Equal(Convert.ToBase64String(cert.RawData), c.Certyfikat);
            Assert.True(Zweryfikuj(KsefCertyfikat.PodpiszXades(KsefCertyfikat.ZadanieUwierzytelnienia(Challenge, Nip), c, Teraz), cert));
        }
        var info = KsefCertyfikat.Opisz(KsefCertyfikat.Wczytaj(pem, zaszyfrowanyPem, Haslo, Teraz), Teraz);
        Assert.Equal((Nip, "wazny", ec ? "EC 256" : "RSA 2048"), (info.Nip, info.Stan, info.RodzajKlucza));
        Assert.InRange(info.DniDoKonca, 699, 700);
        Assert.Contains("Żółć", info.Wlasciciel);
    }

    [Fact]
    public void Wczytanie_Bledy_MowiaCoPoprawic()
    {
        var (cert, klucz) = Nowy(true);
        var (_, obcy) = Nowy(true);
        var (offline, kluczOffline) = Nowy(true, uzycie: X509KeyUsageFlags.NonRepudiation);
        var (stary, kluczStary) = Nowy(true, -10, -1);
        var (slaby, kluczSlaby) = Nowy(false, rsaBity: 1024);
        var pem = B(cert.ExportCertificatePem());
        var zaszyfrowany = B(klucz.ExportEncryptedPkcs8PrivateKeyPem(Haslo, Pbe));
        void Blad(string fragment, byte[]? plik, byte[]? k, string? h = null)
        {
            var e = Assert.Throws<CertyfikatException>(() => KsefCertyfikat.Wczytaj(plik, k, h, Teraz));
            Assert.Contains(fragment, e.Message);
        }
        Blad("Wybierz plik", null, null);
        Blad("Nie rozpoznano", B("cokolwiek!"), zaszyfrowany, Haslo);
        Blad("nie ma certyfikatu", zaszyfrowany, pem, Haslo);
        Blad("Dodaj też plik klucza", pem, null);
        Blad("nie ma klucza", pem, pem);
        Blad("podaj hasło", pem, zaszyfrowany);
        Blad("sprawdź hasło", pem, zaszyfrowany, "zle");
        Blad("sprawdź hasło", cert.Export(X509ContentType.Pfx, Haslo), null, "zle");
        Blad("nie pasuje", pem, B(obcy.ExportPkcs8PrivateKeyPem()));
        Blad("offline", B(offline.ExportCertificatePem()), B(kluczOffline.ExportPkcs8PrivateKeyPem()));
        Blad("wygasł", B(stary.ExportCertificatePem()), B(kluczStary.ExportPkcs8PrivateKeyPem()));
        Blad("za krótki", B(slaby.ExportCertificatePem()), B(kluczSlaby.ExportPkcs8PrivateKeyPem()));
    }

    private sealed class FalszywyKsef(int kodStatusu = 200) : IHttpClientFactory
    {
        public ConcurrentQueue<string> Sciezki { get; } = new();
        public string? Podpisany { get; private set; }
        public string? TypTresci { get; private set; }

        public HttpClient CreateClient(string name) => new(new Obsluga(this));

        private sealed class Obsluga(FalszywyKsef f) : HttpMessageHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
            {
                var sciezka = req.RequestUri!.AbsolutePath;
                f.Sciezki.Enqueue(sciezka);
                if (sciezka == "/v2/auth/xades-signature")
                {
                    f.Podpisany = await req.Content!.ReadAsStringAsync(ct);
                    f.TypTresci = req.Content.Headers.ContentType?.MediaType;
                }
                using var rsa = RSA.Create(2048);
                using var mf = new CertificateRequest("CN=mf", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
                    .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
                var tresc = sciezka switch
                {
                    "/v2/auth/challenge" => $$"""{"challenge":"{{Challenge}}","timestampMs":1798444800000}""",
                    "/v2/security/public-key-certificates" =>
                        $$"""[{"certificate":"{{Convert.ToBase64String(mf.RawData)}}","publicKeyId":"K","usage":["KsefTokenEncryption","SymmetricKeyEncryption"]}]""",
                    "/v2/auth/xades-signature" or "/v2/auth/ksef-token" => """{"referenceNumber":"REF","authenticationToken":{"token":"AT"}}""",
                    "/v2/auth/rev2/REF" when req.Headers.Authorization?.Parameter == "AT" =>
                        $$$"""{"status":{"code":{{{f.Kod}}},"description":"Błąd certyfikatu","details":["Certyfikat odwołany"]}}""",
                    "/v2/auth/token/redeem" => """{"accessToken":{"token":"ACC"},"refreshToken":{"token":"RFR"}}""",
                    _ => null,
                };
                return new HttpResponseMessage(tresc is null ? HttpStatusCode.NotFound : HttpStatusCode.OK)
                {
                    Content = new StringContent(tresc ?? "{}", Encoding.UTF8, "application/json"),
                };
            }
        }

        private int Kod { get; } = kodStatusu;
    }

    [Fact]
    public async Task Logowanie_Certyfikatem_WysylaPodpisanyXml()
    {
        var c = Zapisany();
        var http = new FalszywyKsef();
        var sesja = await new KsefClient(http).Zaloguj("prod", new KsefPoswiadczenia("526-000-00-05", "TOKEN", c));
        Assert.Equal(("ACC", "RFR"), (sesja.AccessToken, sesja.RefreshToken));
        Assert.Equal(["/v2/auth/challenge", "/v2/auth/xades-signature", "/v2/auth/rev2/REF", "/v2/auth/token/redeem"], http.Sciezki);
        Assert.Equal("application/xml", http.TypTresci);
        Assert.Contains($"<Challenge>{Challenge}</Challenge><ContextIdentifier><Nip>{Nip}</Nip>", http.Podpisany);
        using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
        Assert.True(Zweryfikuj(http.Podpisany!, cert));
    }

    [Theory]
    [InlineData(-10, -1, "TOKEN", "token")]
    [InlineData(5, 700, "TOKEN", "token")]
    [InlineData(-1, 700, null, "certyfikat")]
    [InlineData(-10, -1, " ", null)]
    public async Task Logowanie_WybierzMetode(int od, int @do, string? token, string? metoda)
    {
        var http = new FalszywyKsef();
        var p = new KsefPoswiadczenia(Nip, token, Zapisany(true, od, @do));
        Assert.Equal(metoda, p.Metoda(Teraz));
        if (metoda is null)
        {
            Assert.Contains("wygasł", (await Assert.ThrowsAsync<KsefException>(() => new KsefClient(http).Zaloguj("prod", p))).Message);
            Assert.Empty(http.Sciezki);
            return;
        }
        await new KsefClient(http).Zaloguj("prod", p);
        Assert.Contains(metoda == "token" ? "/v2/auth/ksef-token" : "/v2/auth/xades-signature", http.Sciezki);
    }

    [Fact]
    public async Task Logowanie_OdrzuconyCertyfikat_PokazujePowod()
    {
        var e = await Assert.ThrowsAsync<KsefException>(() =>
            new KsefClient(new FalszywyKsef(460)).ZalogujCertyfikatem("prod", Nip, Zapisany()));
        Assert.Contains("460", e.Message);
        Assert.Contains("Certyfikat odwołany", e.Message);
    }

    private sealed class BrakSieci : HttpMessageHandler, IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(this, false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct) =>
            throw new HttpRequestException("odmowa");
    }

    [Fact]
    public async Task Logowanie_BezSieci_DajeCzytelnyKomunikat()
    {
        var e = await Assert.ThrowsAsync<KsefException>(() =>
            new KsefClient(new BrakSieci()).ZalogujCertyfikatem("prod", Nip, Zapisany()));
        Assert.Contains("Brak połączenia z KSeF", e.Message);
    }

    private AppDbContext Baza(string nazwa)
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={Path.Combine(_katalog, nazwa + ".sqlite")}").Options);
        db.EnsureSeeded();
        return db;
    }

    [Fact]
    public void StaraBaza_DostajeTabeleCertyfikatu()
    {
        using (var db = Baza("stara")) db.Database.ExecuteSqlRaw("DROP TABLE CertyfikatyKsef");
        using var po = Baza("stara");
        po.CertyfikatyKsef.Add(Zapisany());
        po.SaveChanges();
        Assert.Equal(1, po.CertyfikatyKsef.Count());
    }

    [Fact]
    public async Task Backup_OdtwarzaCertyfikat_AKopiaBezNiegoGoNieKasuje()
    {
        var kopie = new BackupService(Path.Combine(_katalog, "kopie"));
        var c = Zapisany();
        string pusta, pelna;
        using (var a = Baza("a"))
        {
            pusta = await kopie.Eksport(a);
            a.CertyfikatyKsef.Add(c);
            await a.SaveChangesAsync();
            pelna = await kopie.Eksport(a);
        }
        using (var b = Baza("b"))
        {
            b.CertyfikatyKsef.Add(Zapisany());
            await b.SaveChangesAsync();
        }
        using (var b = Baza("b")) Assert.True((await kopie.Importuj(b, pelna)).CertyfikatKsef);
        using (var b = Baza("b")) Assert.False((await kopie.Importuj(b, pusta)).CertyfikatKsef);
        using var po = Baza("b");
        var zapisany = await po.CertyfikatyKsef.SingleAsync();
        Assert.Equal((c.Certyfikat, c.Klucz, c.Dodano), (zapisany.Certyfikat, zapisany.Klucz, zapisany.Dodano));
        Assert.Throws<BackupException>(() => BackupService.Sprawdz(pelna.Replace(c.Klucz, Zapisany().Klucz)));
    }

    private sealed class Dziennik : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Wpisy { get; } = new();
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel l, EventId id, TState state, Exception? e, Func<TState, Exception?, string> f) =>
            Wpisy.Enqueue(f(state, e) + e);
        public void Dispose() { }
    }

    [Fact]
    public async Task Api_CertyfikatPrzezywaZapisUstawien_IKluczNieWychodziAniDoLogow()
    {
        var dziennik = new Dziennik();
        var ksef = new FalszywyKsef();
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders().SetMinimumLevel(LogLevel.Trace).AddProvider(dziennik);
        builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={Path.Combine(_katalog, "api.sqlite")}"));
        builder.Services.AddSingleton<IHttpClientFactory>(ksef);
        builder.Services.AddScoped<KsefClient>();
        builder.Services.AddScoped<RejestryService>();
        await using var app = builder.Build();
        using (var z = app.Services.CreateScope()) z.ServiceProvider.GetRequiredService<AppDbContext>().EnsureSeeded();
        ApiEndpoints.Map(app);
        KsefEndpoints.Map(app);
        await app.StartAsync();
        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };

        var (cert, klucz) = Nowy(true);
        var plikKlucza = B(klucz.ExportEncryptedPkcs8PrivateKeyPem(Haslo, Pbe));
        var odpowiedzi = new List<string>();
        async Task<JsonElement> Wyslij(HttpMethod m, string url, object? tresc = null, HttpStatusCode kod = HttpStatusCode.OK)
        {
            using var req = new HttpRequestMessage(m, url) { Content = tresc is null ? null : JsonContent.Create(tresc) };
            using var res = await http.SendAsync(req);
            var tekst = await res.Content.ReadAsStringAsync();
            odpowiedzi.Add(tekst);
            Assert.True(kod == res.StatusCode, tekst);
            return JsonDocument.Parse(tekst).RootElement;
        }

        var brak = await Wyslij(HttpMethod.Get, "/api/ksef/status");
        Assert.False(brak.GetProperty("skonfigurowany").GetBoolean());
        await Wyslij(HttpMethod.Put, "/api/ksef/certyfikat",
            new { certyfikat = B(cert.ExportCertificatePem()), klucz = plikKlucza, haslo = "zle" }, HttpStatusCode.BadRequest);
        await Wyslij(HttpMethod.Put, "/api/ksef/certyfikat",
            new { certyfikat = B(cert.ExportCertificatePem()), klucz = plikKlucza, haslo = Haslo });

        var ustawienia = System.Text.Json.Nodes.JsonNode.Parse((await Wyslij(HttpMethod.Get, "/api/settings")).GetRawText())!;
        ustawienia["firmaNip"] = Nip;
        await Wyslij(HttpMethod.Put, "/api/settings", ustawienia);
        await Wyslij(HttpMethod.Put, "/api/settings", new { firmaNip = Nip });
        await Wyslij(HttpMethod.Patch, "/api/settings", new { ksefToken = (string?)null, certyfikat = "", klucz = "" });

        var status = await Wyslij(HttpMethod.Get, "/api/ksef/status");
        Assert.Equal("certyfikat", status.GetProperty("metoda").GetString());
        Assert.Equal("wazny", status.GetProperty("certyfikat").GetProperty("stan").GetString());
        Assert.StartsWith("Certyfikat działa", (await Wyslij(HttpMethod.Post, "/api/ksef/sprawdz", new { })).GetProperty("info").GetString());
        Assert.Contains("/v2/auth/xades-signature", ksef.Sciezki);

        var pkcs8 = Convert.ToBase64String(klucz.ExportPkcs8PrivateKey());
        string[] sekrety = [Haslo, pkcs8, pkcs8[^40..], Convert.ToBase64String(plikKlucza)[60..120], Encoding.ASCII.GetString(plikKlucza)[60..100]];
        Assert.NotEmpty(dziennik.Wpisy);
        foreach (var s in sekrety)
        {
            Assert.DoesNotContain(dziennik.Wpisy, w => w.Contains(s));
            Assert.DoesNotContain(odpowiedzi, o => o.Contains(s));
        }

        var po = await Wyslij(HttpMethod.Delete, "/api/ksef/certyfikat");
        Assert.Equal(JsonValueKind.Null, po.GetProperty("certyfikat").ValueKind);
        await Wyslij(HttpMethod.Post, "/api/ksef/sprawdz", new { }, HttpStatusCode.BadRequest);
        await app.StopAsync();
    }
}

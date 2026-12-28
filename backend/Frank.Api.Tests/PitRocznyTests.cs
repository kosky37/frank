using System.Text.Json;
using System.Xml.Linq;
using Frank.Api.Endpoints;
using Frank.Api.Services;

namespace Frank.Api.Tests;

public class PitRocznyTests
{
    private static readonly JsonSerializerOptions Opcje = new(JsonSerializerDefaults.Web);

    private static readonly PitRocznyBuilder.Osoba Osoba = new("5250000000", "Żaneta", "Testowa-Łąka", "1990-05-17", "1435");

    private static readonly PitRocznyBuilder.Adres Adres =
        new("mazowieckie", "Warszawa", "Warszawa", "Testowa", "1A", "2", "Warszawa", "00-001");

    private static readonly string Schematy = Path.Combine(AppContext.BaseDirectory, "Schemas");

    private static readonly PitRocznyBuilder.Wzor Wzor = PitRocznyBuilder.ZnajdzWzor("PIT-28", 2026);

    private static List<JsonElement> Przyklady() => [.. JsonDocument.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "pit28-przyklady.json"))).RootElement.EnumerateArray()];

    private static PitRocznyBuilder.Zeznanie Zeznanie(JsonElement p)
    {
        var pola = p.GetProperty("pola").Deserialize<Dictionary<string, JsonElement>>(Opcje)!;
        var korekta = pola.ContainsKey("P_7");
        return new(Osoba, Adres, pola, p.GetProperty("pitO").Deserialize<PitRocznyBuilder.ZalacznikPitO>(Opcje),
            korekta ? 2 : 1, korekta ? "Poprawiono kwotę przychodu zwolnionego." : null);
    }

    public static TheoryData<int> Numery() => [.. Enumerable.Range(0, Przyklady().Count)];

    [Theory]
    [MemberData(nameof(Numery))]
    public void Pit28_ZgodnyZeSchematemMf(int i)
    {
        var p = Przyklady()[i];
        var xml = PitRocznyBuilder.Zbuduj(Wzor, Zeznanie(p), Schematy);
        var wal = PitRocznyBuilder.Waliduj(Wzor, xml, Schematy);
        Assert.True(wal.Ok && !wal.Pominieta, $"{p.GetProperty("nazwa")}: {string.Join("; ", wal.Bledy.Take(5))}");
        var doc = XDocument.Parse(xml);
        XNamespace ns = Wzor.Przestrzen;
        foreach (var pole in p.GetProperty("pola").EnumerateObject())
            Assert.Single(doc.Descendants(ns + pole.Name));
    }

    [Fact]
    public void Pit28_ZalacznikiTylkoGdySaPotrzebne()
    {
        var przyklady = Przyklady();
        string Xml(int i) => PitRocznyBuilder.Zbuduj(Wzor, Zeznanie(przyklady[i]), Schematy);
        Assert.DoesNotContain("Zalaczniki", Xml(0));
        Assert.Contains("Zalacznik_PIT_O", Xml(1));
        Assert.DoesNotContain("Zalacznik_ORD-ZU", Xml(1));
        Assert.Contains("Zalacznik_ORD-ZU", Xml(2));
    }

    [Fact]
    public void Walidacja_OdrzucaBledneIPominiete()
    {
        var xml = PitRocznyBuilder.Zbuduj(Wzor, Zeznanie(Przyklady()[0]), Schematy);
        var zly = PitRocznyBuilder.Waliduj(Wzor, xml.Replace("<P_100>", "<P_100>-"), Schematy);
        Assert.False(zly.Ok);
        Assert.False(zly.Pominieta);
        Assert.False(PitEndpoints.CzySprawdzony(zly));
        var bezSchematu = PitRocznyBuilder.Waliduj(Wzor, xml, Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")));
        Assert.True(bezSchematu.Pominieta);
        Assert.False(PitEndpoints.CzySprawdzony(bezSchematu));
        Assert.False(PitEndpoints.CzySprawdzony(new(true, [], true)));
    }

    [Fact]
    public void UrzadWyspecjalizowany_NiePrzechodzi()
    {
        var xml = PitRocznyBuilder.Zbuduj(Wzor, Zeznanie(Przyklady()[0]) with { Osoba = Osoba with { KodUrzedu = "1471" } }, Schematy);
        var wal = PitRocznyBuilder.Waliduj(Wzor, xml, Schematy);
        Assert.False(wal.Ok);
        Assert.Contains(wal.Bledy, b => b.Contains(":KodUrzedu'"));
    }

    [Fact]
    public void BrakWzoru_DajeJasnyBlad()
    {
        Assert.Contains("2027", Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.ZnajdzWzor("PIT-28", 2027)).Message);
        Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.ZnajdzWzor("PIT-28", 2025));
        Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.ZnajdzWzor("PIT-36L", 2026));
    }

    [Fact]
    public void BrakiDanych_SaWymienione()
    {
        var z = Zeznanie(Przyklady()[0]) with { Adres = Adres with { KodPocztowy = "00001", Gmina = "" }, Osoba = Osoba with { Nip = "" } };
        var e = Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.Zbuduj(Wzor, z, Schematy));
        Assert.Contains("NIP firmy", e.Message);
        Assert.Contains("gmina", e.Message);
        Assert.Contains("kod pocztowy", e.Message);
    }

    [Theory]
    [InlineData("P_232")]
    [InlineData("P_144")]
    [InlineData("P_217")]
    [InlineData("P_238")]
    [InlineData("P_35")]
    public void NiespojneKwoty_BlokujaPlik(string pole)
    {
        var z = Zeznanie(Przyklady()[0]);
        z.Pola[pole] = JsonSerializer.SerializeToElement(12345);
        Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.Zbuduj(Wzor, z, Schematy));
    }

    [Fact]
    public void PoleSpozaWzoru_BlokujePlik()
    {
        var z = Zeznanie(Przyklady()[0]);
        z.Pola["P_999"] = JsonSerializer.SerializeToElement(1);
        Assert.Contains("P_999", Assert.Throws<PitRocznyException>(() => PitRocznyBuilder.Zbuduj(Wzor, z, Schematy)).Message);
    }

    [Fact]
    public void Upo_WymagaNumeruReferencyjnego()
    {
        Assert.True(PitEndpoints.CzytajUpo("<p:Potwierdzenie xmlns:p=\"x\"><p:NumerReferencyjny> abc123 </p:NumerReferencyjny></p:Potwierdzenie>", out var nr));
        Assert.Equal("abc123", nr);
        Assert.True(PitEndpoints.CzytajUpo("<ds:Signature xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\"><ds:SignedInfo/><ds:Object Id=\"o-id-1\"><Potwierdzenie wersjaSchemy=\"6-0\"><NumerReferencyjny>def456</NumerReferencyjny><KodFormularza>PIT-28</KodFormularza><Przyjeto>true</Przyjeto></Potwierdzenie></ds:Object></ds:Signature>", out var zPodpisem));
        Assert.Equal("def456", zPodpisem);
        Assert.False(PitEndpoints.CzytajUpo("<Deklaracja><NumerReferencyjny>1</NumerReferencyjny></Deklaracja>", out _));
        Assert.False(PitEndpoints.CzytajUpo("<Potwierdzenie/>", out _));
        Assert.False(PitEndpoints.CzytajUpo("%PDF-1.7", out _));
    }
}

using System.Text.Json;
using Frank.Api.Endpoints;
using Frank.Api.Models;
using Frank.Api.Reference;
using Frank.Api.Services;
using Frank.Api.Tax;

namespace Frank.Api.Tests;

public sealed class ParzystoscTests
{
    private static readonly JsonElement Dane = JsonDocument.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "parzystosc.json"))).RootElement;

    private static decimal? Opcjonalna(JsonElement e) => e.ValueKind == JsonValueKind.Null ? null : e.GetDecimal();

    [Fact]
    public void TabeleStawek_JakWTypeScript()
    {
        foreach (var o in Dane.GetProperty("stawki").EnumerateArray())
        {
            var s = Slowniki.StawkiNaRok(o.GetProperty("rok").GetInt32());
            Assert.Equal(o.GetProperty("rok").GetInt32(), s.Rok);
            Assert.Equal(o.GetProperty("zusDuzySpoleczne").GetDecimal(), s.ZusDuzySpoleczne);
            Assert.Equal(o.GetProperty("zusDuzyFP").GetDecimal(), s.ZusDuzyFp);
            Assert.Equal(o.GetProperty("zusZdrowotnaMin").GetDecimal(), s.ZusZdrowotnaMin);
            Assert.Equal(o.GetProperty("zusZdrowotnaMinStyczen").GetDecimal(), s.ZusZdrowotnaMinStyczen);
            Assert.Equal(o.GetProperty("liniowyZdrowotnaLimit").GetDecimal(), s.LiniowyZdrowotnaLimit);
            Assert.Equal(o.GetProperty("ryczaltZdrowotnaTiers").EnumerateArray().Select(x => x.GetDecimal()), s.RyczaltZdrowotnaTiers);
            Assert.Equal(o.GetProperty("vatLimitZwolnienia").GetDecimal(), s.VatLimitZwolnienia);
            Assert.Equal(o.GetProperty("placaMinimalna").GetDecimal(), s.PlacaMinimalna);
            Assert.Equal(o.GetProperty("przecietnePrognozowane").GetDecimal(), s.PrzecietnePrognozowane);
            Assert.Equal(o.GetProperty("preferencyjnaBaza").GetDecimal(), s.PreferencyjnaBaza);
            Assert.Equal(o.GetProperty("zusPreferencyjnySpoleczne").GetDecimal(), s.ZusPreferencyjnySpoleczne);
            Assert.Equal(o.GetProperty("ryczaltLimitWejscia").GetDecimal(), s.RyczaltLimitWejscia);
            Assert.Equal(
                o.GetProperty("nieogloszone").EnumerateArray().Select(n => (n.GetProperty("klucz").GetString()!, n.GetProperty("zRoku").GetInt32())),
                s.Nieogloszone.Select(n => (n.Klucz, n.ZRoku)));
        }
    }

    [Fact]
    public void Zus_JakWTypeScript()
    {
        var przypadki = Dane.GetProperty("zus").EnumerateArray().ToList();
        Assert.NotEmpty(przypadki);
        foreach (var p in przypadki)
        {
            var u = new TaxpayerSettings
            {
                FormaOpodatkowania = p.GetProperty("forma").GetString()!,
                ZusSchemat = p.GetProperty("schemat").GetString()!,
                ZusSpoleczneMies = p.GetProperty("spoleczne").GetDecimal(),
                ZusFpMies = p.GetProperty("fp").GetDecimal(),
                ZusZdrowotnaMies = p.GetProperty("zdrowotna").GetDecimal(),
            };
            var miesiac = p.GetProperty("miesiac").GetString()!;
            var z = ZusCalc.Miesieczny(u, Opcjonalna(p.GetProperty("dochod")), miesiac, Opcjonalna(p.GetProperty("przychodPoSpolecznych")));
            var o = p.GetProperty("oczekiwane");
            Assert.True(
                (o.GetProperty("spoleczne").GetDecimal(), o.GetProperty("zdrowotna").GetDecimal(), o.GetProperty("fp").GetDecimal(), o.GetProperty("razem").GetDecimal())
                    == (z.Spoleczne, z.Zdrowotna, z.Fp, z.Razem),
                $"{p}: {z}");
            Assert.Equal(z.Spoleczne, TaxAggregator.Aggregate(miesiac, [], [], u).ZusSpoleczne);
        }
    }

    [Fact]
    public void ZdrowotnaWRoku_KeduJakKsiegaRoku()
    {
        foreach (var p in Dane.GetProperty("rokZdrowotnej").EnumerateArray())
        {
            var u = new TaxpayerSettings
            {
                FormaOpodatkowania = p.GetProperty("forma").GetString()!,
                ZusSchemat = "duzy",
                ZusSpoleczneMies = p.GetProperty("spoleczne").GetDecimal(),
                ZusFpMies = 138.47m,
                DataRozpoczeciaDzialalnosci = p.GetProperty("start").GetString()![..7] + "-01",
                WakacjeSkladkoweMiesiac = p.GetProperty("wakacje").GetString(),
            };
            var sales = p.GetProperty("przychody").EnumerateObject().Select(m => new SalesInvoice
            {
                Numer = m.Name, DataSprzedazy = m.Name + "-28", Status = "wystawiona",
                PozycjeJson = $$"""[{"nazwa":"dev","ilosc":1,"cenaNetto":{{m.Value.GetRawText()}},"stawkaVat":0.23}]""",
            }).ToList();
            foreach (var o in p.GetProperty("oczekiwane").EnumerateArray())
            {
                var miesiac = o.GetProperty("miesiac").GetString()!;
                var b = ZusEndpoints.Podstawy(miesiac, sales, [], u);
                var z = ZusCalc.Miesieczny(u, b.DochodPoprzedni, miesiac,
                    u.FormaOpodatkowania == "ryczalt" ? b.PrzychodPoSpolecznych : null);
                Assert.Equal(
                    (p.GetProperty("nazwa").GetString(), miesiac, o.GetProperty("zdrowotna").GetDecimal(), o.GetProperty("podstawa").GetDecimal()),
                    (p.GetProperty("nazwa").GetString(), miesiac, z.Zdrowotna,
                        ZusCalc.PodstawaZdrowotnej(u.FormaOpodatkowania, z.Zdrowotna, b.DochodPoprzedni, miesiac)));
            }
        }
    }

    [Theory]
    [InlineData("ryczalt", 461.66, 0, "2025-06", 5129.51)]
    [InlineData("ryczalt", 769.43, 0, "2025-06", 8549.18)]
    [InlineData("ryczalt", 1495.04, 0, "2026-06", 16611.55)]
    [InlineData("liniowy", 381.78, 0, "2025-01", 4242)]
    [InlineData("liniowy", 314.96, 0, "2025-02", 3499.50)]
    [InlineData("skala", 314.96, 0, "2026-01", 3499.50)]
    [InlineData("skala", 900, 10000, "2026-05", 10000)]
    public void PodstawaZdrowotnej_WDra(string forma, double zdrowotna, double dochod, string miesiac, double oczekiwana) =>
        Assert.Equal((decimal)oczekiwana, ZusCalc.PodstawaZdrowotnej(forma, (decimal)zdrowotna, (decimal)dochod, miesiac));

    [Fact]
    public void DraZaKwiecien_RoczneRozliczenieZdrowotnej()
    {
        var u = new TaxpayerSettings
        {
            FormaOpodatkowania = "ryczalt", ZusSchemat = "duzy", ZusSpoleczneMies = 1649.82m, ZusZdrowotnaMies = 830.58m,
            DataRozpoczeciaDzialalnosci = "2019-03-01", ZdrowotnaDoplataRoczna = 600m, ZdrowotnaDoplataRok = 2025,
        };
        var sales = Enumerable.Range(1, 12).Select(m => new SalesInvoice
        {
            DataSprzedazy = $"2026-{m:D2}-28", Status = "wystawiona",
            PozycjeJson = """[{"nazwa":"dev","ilosc":1,"cenaNetto":22000,"stawkaVat":0.23}]""",
        }).ToList();
        ZusKeduBuilder.Roczne? Roczne(string m) => ZusEndpoints.RozliczenieRoczne(m, sales, [], u);

        Assert.Equal(new ZusKeduBuilder.Roczne(2026, 264000m - 1518.98m - 11 * 1649.82m, 110743.68m, 9966.93m, 2 * 498.35m + 10 * 830.58m), Roczne("2027-04"));
        Assert.Equal(664.43m, Roczne("2027-04")!.Doplata);
        Assert.Contains("wyliczony z faktur", ZusEndpoints.UwagaRoczna("2027-04", u, Roczne("2027-04")));
        Assert.Equal(new ZusKeduBuilder.Roczne(2025, 0, 0, 0, 0), Roczne("2026-04"));
        Assert.Contains("za 2025 (dopłata 600,00 zł)", ZusEndpoints.UwagaRoczna("2026-04", u, Roczne("2026-04")));
        Assert.Null(Roczne("2026-05"));
        u.DataRozpoczeciaDzialalnosci = "2026-01-02";
        Assert.Null(Roczne("2026-04"));
    }

    [Fact]
    public void RokBezDokumentow_BierzeProgZUstawien()
    {
        var u = new TaxpayerSettings { FormaOpodatkowania = "ryczalt", ZusSchemat = "duzy", ZusSpoleczneMies = 1649.82m, ZusZdrowotnaMies = 830.58m };
        List<SalesInvoice> sales = [new() { DataSprzedazy = "2026-01-28", Status = "wystawiona", PozycjeJson = """[{"nazwa":"dev","ilosc":1,"cenaNetto":20000,"stawkaVat":0.23}]""" }];
        decimal Zdrowotna(string m) => ZusCalc.Miesieczny(u, null, m, ZusEndpoints.Podstawy(m, sales, [], u).PrzychodPoSpolecznych).Zdrowotna;
        Assert.Equal(769.43m, Zdrowotna("2025-12"));
        Assert.Equal(498.35m, Zdrowotna("2026-01"));
        Assert.Equal(498.35m, Zdrowotna("2027-12"));
    }

    [Fact]
    public void PitLiniowy_LimitZdrowotnejZRoku()
    {
        foreach (var p in Dane.GetProperty("pitLiniowy").EnumerateArray())
        {
            var r = PitCalc.Roczny(
                p.GetProperty("przychod").GetDecimal(), p.GetProperty("koszty").GetDecimal(),
                p.GetProperty("spoleczne").GetDecimal(), p.GetProperty("zdrowotna").GetDecimal(),
                new TaxpayerSettings { FormaOpodatkowania = "liniowy" }, null, p.GetProperty("rok").GetInt32());
            Assert.Equal((p.GetProperty("podstawa").GetDecimal(), p.GetProperty("podatek").GetDecimal()), (r.Podstawa, r.Podatek));
        }
    }

    [Theory]
    [InlineData(1649.82, false)]
    [InlineData(1757.17, false)]
    [InlineData(1788.29, true)]
    [InlineData(1904.66, true)]
    public void Kedu2027_PodzialSumujeSieDoSkladek(double wpisane, bool chorobowe)
    {
        var u = new TaxpayerSettings { ZusSpoleczneMies = (decimal)wpisane };
        var spoleczne = ZusCalc.SpoleczneNaRok(u, 2027);
        var podstawa = ZusCalc.PodstawaSchematu("duzy", Slowniki.StawkiNaRok(2027))!.Value;
        Assert.Equal(6019.80m, podstawa);
        Assert.Equal(chorobowe, ZusEndpoints.CzyChorobowe(podstawa, spoleczne));
        var f = ZusKeduBuilder.ProponujPodzial(podstawa, chorobowe, 0, 0);
        Assert.Equal(spoleczne, f.Emerytalne + f.Rentowe + f.Chorobowe + f.Wypadkowe);
    }
}

namespace Frank.Api.Models;

public sealed class Wysylka
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Typ { get; set; } = "jpk";
    public string Formularz { get; set; } = "";
    public string Okres { get; set; } = "";
    public int CelZlozenia { get; set; } = 1;
    public string Status { get; set; } = "wyslana";
    public string Zrodlo { get; set; } = "frank";
    public string DataWyslania { get; set; } = "";
    public string? NumerReferencyjny { get; set; }
    public string? SesjaRef { get; set; }
    public string? DokumentId { get; set; }
    public int? KodStatusu { get; set; }
    public string? Opis { get; set; }
    public decimal? Kwota { get; set; }
    public string? Upo { get; set; }
    public string? Xml { get; set; }
}

public sealed class WpisMagazynu
{
    public string Klucz { get; set; } = "";
    public string Json { get; set; } = "null";
    public string Zmieniono { get; set; } = "";
}

public sealed record WysylkaDto(
    string Id, string Typ, string Formularz, string Okres, int CelZlozenia,
    string Status, string Zrodlo, string DataWyslania,
    string? NumerReferencyjny, string? DokumentId, int? KodStatusu, string? Opis,
    decimal? Kwota, bool MaUpo, bool MaXml)
{
    public static WysylkaDto Z(Wysylka w) => new(
        w.Id, w.Typ, w.Formularz, w.Okres, w.CelZlozenia, w.Status, w.Zrodlo, w.DataWyslania,
        w.NumerReferencyjny, w.DokumentId, w.KodStatusu, w.Opis, w.Kwota,
        !string.IsNullOrEmpty(w.Upo), !string.IsNullOrEmpty(w.Xml));
}

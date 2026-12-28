using System.Globalization;
using System.Numerics;
using System.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using Frank.Api.Data;
using Frank.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Frank.Api.Services;

public sealed class CertyfikatException(string message) : Exception(message);

public sealed record CertyfikatInfo(
    string Wlasciciel, string? Nip, string NumerSeryjny, string RodzajKlucza,
    string WaznyOd, string WaznyDo, int DniDoKonca, string Stan, string Dodano);

public static partial class KsefCertyfikat
{
    [GeneratedRegex(@"(?:TINPL|VATPL|NIP)\D*(\d{10})(?!\d)")]
    private static partial Regex WzorNip();

    public static CertyfikatKsef Wczytaj(byte[]? plik, byte[]? plikKlucza, string? haslo, DateTimeOffset teraz)
    {
        if (plik is not { Length: > 0 }) throw new CertyfikatException("Wybierz plik certyfikatu.");
        var (cert, pkcs8) = Odczytaj(plik, plikKlucza is { Length: > 0 } ? plikKlucza : null, haslo ?? "");
        using (cert)
        {
            SprawdzPrzeznaczenie(cert);
            if (cert.NotAfter.ToUniversalTime() <= teraz.UtcDateTime)
                throw new CertyfikatException($"Ten certyfikat wygasł {Czas(cert.NotAfter):dd.MM.yyyy}. Pobierz nowy w Aplikacji Podatnika KSeF.");
            SprawdzPare(cert, pkcs8);
            return new CertyfikatKsef
            {
                Certyfikat = Convert.ToBase64String(cert.RawData),
                Klucz = Convert.ToBase64String(pkcs8),
                Dodano = Czas(teraz.UtcDateTime).ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture),
            };
        }
    }

    public static void SprawdzZapisany(CertyfikatKsef c)
    {
        try
        {
            using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
            SprawdzPare(cert, Convert.FromBase64String(c.Klucz));
        }
        catch (Exception e) when (e is FormatException or CryptographicException or ArgumentNullException)
        {
            throw new CertyfikatException("Zapisany certyfikat KSeF jest uszkodzony.");
        }
    }

    public static CertyfikatInfo Opisz(CertyfikatKsef c, DateTimeOffset teraz)
    {
        using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
        var pola = Pola(cert);
        var identyfikator = pola.GetValueOrDefault("2.5.4.5") ?? pola.GetValueOrDefault("2.5.4.97") ?? "";
        var nip = WzorNip().Match(identyfikator);
        using var rsa = cert.GetRSAPublicKey();
        using var ec = cert.GetECDsaPublicKey();
        return new CertyfikatInfo(
            pola.GetValueOrDefault("2.5.4.3") ?? "",
            nip.Success ? nip.Groups[1].Value : null,
            cert.SerialNumber,
            rsa is not null ? $"RSA {rsa.KeySize}" : $"EC {ec?.KeySize}",
            Czas(cert.NotBefore).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            Czas(cert.NotAfter).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            (int)Math.Floor((cert.NotAfter.ToUniversalTime() - teraz.UtcDateTime).TotalDays),
            Stan(cert, teraz),
            c.Dodano);
    }

    public static bool CzyWazny(CertyfikatKsef c, DateTimeOffset teraz)
    {
        using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
        return Stan(cert, teraz) == "wazny";
    }

    private static string Stan(X509Certificate2 cert, DateTimeOffset teraz) =>
        cert.NotAfter.ToUniversalTime() <= teraz.UtcDateTime ? "wygasl"
        : cert.NotBefore.ToUniversalTime() > teraz.UtcDateTime ? "przyszly"
        : "wazny";

    private static DateTimeOffset Czas(DateTime d)
    {
        var utc = new DateTimeOffset(d.ToUniversalTime());
        return TimeZoneInfo.TryFindSystemTimeZoneById("Europe/Warsaw", out var strefa) ? TimeZoneInfo.ConvertTime(utc, strefa) : utc;
    }

    private static Dictionary<string, string> Pola(X509Certificate2 cert)
    {
        var pola = new Dictionary<string, string>();
        foreach (var rdn in cert.SubjectName.EnumerateRelativeDistinguishedNames())
            if (!rdn.HasMultipleElements && rdn.GetSingleElementType().Value is { } oid)
                pola.TryAdd(oid, rdn.GetSingleElementValue() ?? "");
        return pola;
    }

    private static (X509Certificate2 Cert, byte[] Pkcs8) Odczytaj(byte[] plik, byte[]? plikKlucza, string haslo)
    {
        var tekst = Encoding.Latin1.GetString(plik);
        if (tekst.Contains("-----BEGIN"))
        {
            if (!tekst.Contains("-----BEGIN CERTIFICATE-----"))
                throw new CertyfikatException("W pierwszym pliku nie ma certyfikatu. Wybierz plik .crt, .pem albo .p12.");
            X509Certificate2 pem;
            try { pem = X509Certificate2.CreateFromPem(tekst); }
            catch (CryptographicException) { throw new CertyfikatException("Plik certyfikatu jest uszkodzony."); }
            if (plikKlucza is null && !tekst.Contains("PRIVATE KEY-----"))
                throw new CertyfikatException("Dodaj też plik klucza prywatnego (.key).");
            return (pem, WczytajKlucz(pem, plikKlucza ?? plik, haslo));
        }
        var der = Binarnie(plik, tekst);
        X509ContentType typ;
        try { typ = X509Certificate2.GetCertContentType(der); }
        catch (CryptographicException) { typ = X509ContentType.Unknown; }
        if (typ == X509ContentType.Cert)
        {
            if (plikKlucza is null) throw new CertyfikatException("Dodaj też plik klucza prywatnego (.key).");
            var cert = X509CertificateLoader.LoadCertificate(der);
            return (cert, WczytajKlucz(cert, plikKlucza, haslo));
        }
        if (typ != X509ContentType.Pfx)
            throw new CertyfikatException("Nie rozpoznano pliku certyfikatu. Wybierz plik .crt, .pem albo .p12.");
        X509Certificate2 pfx;
        try
        {
            pfx = X509CertificateLoader.LoadPkcs12(der, haslo,
                X509KeyStorageFlags.Exportable | X509KeyStorageFlags.EphemeralKeySet);
        }
        catch (CryptographicException)
        {
            throw new CertyfikatException("Nie udało się otworzyć pliku .p12 — sprawdź hasło.");
        }
        using AsymmetricAlgorithm? klucz = (AsymmetricAlgorithm?)pfx.GetRSAPrivateKey() ?? pfx.GetECDsaPrivateKey();
        if (klucz is null) throw new CertyfikatException("Plik .p12 nie zawiera klucza prywatnego.");
        return (pfx, Eksportuj(klucz));
    }

    private static byte[] Binarnie(byte[] plik, string tekst)
    {
        try { return Convert.FromBase64String(tekst.Trim()); }
        catch (FormatException) { return plik; }
    }

    private static byte[] WczytajKlucz(X509Certificate2 cert, byte[] plik, string haslo)
    {
        using var klucz = NowyKlucz(cert);
        var tekst = Encoding.Latin1.GetString(plik);
        try
        {
            if (tekst.Contains("-----BEGIN"))
            {
                if (!tekst.Contains("PRIVATE KEY-----"))
                    throw new CertyfikatException("W drugim pliku nie ma klucza prywatnego. Wybierz plik .key.");
                if (tekst.Contains("-----BEGIN ENCRYPTED PRIVATE KEY-----"))
                {
                    if (haslo.Length == 0) throw new CertyfikatException("Klucz jest zaszyfrowany — podaj hasło ustawione przy pobieraniu certyfikatu.");
                    klucz.ImportFromEncryptedPem(tekst, haslo);
                }
                else klucz.ImportFromPem(tekst);
            }
            else if (haslo.Length > 0) klucz.ImportEncryptedPkcs8PrivateKey(haslo, Binarnie(plik, tekst), out _);
            else klucz.ImportPkcs8PrivateKey(Binarnie(plik, tekst), out _);
            return Eksportuj(klucz);
        }
        catch (Exception e) when (e is CryptographicException or ArgumentException)
        {
            throw new CertyfikatException("Nie udało się odczytać klucza prywatnego — sprawdź hasło i czy to klucz do tego certyfikatu.");
        }
    }

    private static AsymmetricAlgorithm NowyKlucz(X509Certificate2 cert) => cert.PublicKey.Oid.Value switch
    {
        "1.2.840.113549.1.1.1" => RSA.Create(),
        "1.2.840.10045.2.1" => ECDsa.Create(),
        _ => throw new CertyfikatException("Nieobsługiwany rodzaj klucza — KSeF przyjmuje RSA i EC."),
    };

    private static byte[] Eksportuj(AsymmetricAlgorithm klucz)
    {
        try { return klucz.ExportPkcs8PrivateKey(); }
        catch (CryptographicException)
        {
            var haslo = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            var zaszyfrowany = klucz.ExportEncryptedPkcs8PrivateKey(haslo,
                new PbeParameters(PbeEncryptionAlgorithm.Aes256Cbc, HashAlgorithmName.SHA256, 2000));
            using AsymmetricAlgorithm kopia = klucz is RSA ? RSA.Create() : ECDsa.Create();
            kopia.ImportEncryptedPkcs8PrivateKey(haslo, zaszyfrowany, out _);
            return kopia.ExportPkcs8PrivateKey();
        }
    }

    private static void SprawdzPrzeznaczenie(X509Certificate2 cert)
    {
        var uzycie = cert.Extensions.OfType<X509KeyUsageExtension>().FirstOrDefault()?.KeyUsages;
        if (uzycie is { } u && (u & X509KeyUsageFlags.DigitalSignature) == 0)
            throw new CertyfikatException((u & X509KeyUsageFlags.NonRepudiation) != 0
                ? "To certyfikat typu „offline” (do kodów QR). Do logowania potrzebny jest certyfikat typu „uwierzytelnianie”."
                : "Ten certyfikat nie służy do uwierzytelniania.");
        using var klucz = KluczPubliczny(cert);
        if (klucz.KeySize < (klucz is RSA ? 2048 : 256))
            throw new CertyfikatException("Klucz certyfikatu jest za krótki — KSeF wymaga RSA 2048 albo EC P-256.");
    }

    private static AsymmetricAlgorithm KluczPubliczny(X509Certificate2 cert) =>
        (AsymmetricAlgorithm?)cert.GetRSAPublicKey() ?? cert.GetECDsaPublicKey()
        ?? throw new CertyfikatException("Nieobsługiwany rodzaj klucza — KSeF przyjmuje RSA i EC.");

    private static void SprawdzPare(X509Certificate2 cert, byte[] pkcs8)
    {
        var proba = RandomNumberGenerator.GetBytes(32);
        bool pasuje;
        try
        {
            var podpis = PodpiszDane(cert, pkcs8, proba);
            using var publiczny = KluczPubliczny(cert);
            pasuje = publiczny is RSA rsa
                ? rsa.VerifyData(proba, podpis, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
                : ((ECDsa)publiczny).VerifyData(proba, podpis, HashAlgorithmName.SHA256);
        }
        catch (CryptographicException) { pasuje = false; }
        if (!pasuje) throw new CertyfikatException("Klucz prywatny nie pasuje do tego certyfikatu.");
    }

    private static byte[] PodpiszDane(X509Certificate2 cert, byte[] pkcs8, byte[] dane)
    {
        using var klucz = NowyKlucz(cert);
        klucz.ImportPkcs8PrivateKey(pkcs8, out _);
        return klucz is RSA rsa
            ? rsa.SignData(dane, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            : ((ECDsa)klucz).SignData(dane, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }

    private const string Ds = "http://www.w3.org/2000/09/xmldsig#";
    private const string Xades = "http://uri.etsi.org/01903/v1.3.2#";
    private const string C14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
    private const string ExcC14n = "http://www.w3.org/2001/10/xml-exc-c14n#";
    private const string Sha256 = "http://www.w3.org/2001/04/xmlenc#sha256";

    public static string ZadanieUwierzytelnienia(string challenge, string nip) =>
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>" +
        "<AuthTokenRequest xmlns=\"http://ksef.mf.gov.pl/auth/token/2.0\">" +
        $"<Challenge>{SecurityElement.Escape(challenge)}</Challenge>" +
        $"<ContextIdentifier><Nip>{SecurityElement.Escape(nip)}</Nip></ContextIdentifier>" +
        "<SubjectIdentifierType>certificateSubject</SubjectIdentifierType>" +
        "</AuthTokenRequest>";

    public static string PodpiszXades(string xml, CertyfikatKsef c, DateTimeOffset teraz)
    {
        using var cert = X509CertificateLoader.LoadCertificate(Convert.FromBase64String(c.Certyfikat));
        var numer = new BigInteger(cert.SerialNumberBytes.Span, isUnsigned: false, isBigEndian: true)
            .ToString(CultureInfo.InvariantCulture);
        var czas = teraz.UtcDateTime.AddMinutes(-1).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var wlasciwosci =
            $"<xades:SignedProperties xmlns:xades=\"{Xades}\" xmlns=\"{Ds}\" Id=\"SignedProperties\">" +
            "<xades:SignedSignatureProperties>" +
            $"<xades:SigningTime>{czas}</xades:SigningTime>" +
            "<xades:SigningCertificate><xades:Cert>" +
            $"<xades:CertDigest><DigestMethod Algorithm=\"{Sha256}\"/><DigestValue>{Skrot(cert.RawData)}</DigestValue></xades:CertDigest>" +
            $"<xades:IssuerSerial><X509IssuerName>{SecurityElement.Escape(cert.Issuer)}</X509IssuerName><X509SerialNumber>{numer}</X509SerialNumber></xades:IssuerSerial>" +
            "</xades:Cert></xades:SigningCertificate>" +
            "</xades:SignedSignatureProperties></xades:SignedProperties>";
        var algorytm = "http://www.w3.org/2001/04/xmldsig-more#" +
            (cert.PublicKey.Oid.Value == "1.2.840.10045.2.1" ? "ecdsa-sha256" : "rsa-sha256");
        var signedInfo =
            $"<SignedInfo xmlns=\"{Ds}\">" +
            $"<CanonicalizationMethod Algorithm=\"{C14n}\"/>" +
            $"<SignatureMethod Algorithm=\"{algorytm}\"/>" +
            "<Reference URI=\"\"><Transforms>" +
            $"<Transform Algorithm=\"{Ds}enveloped-signature\"/><Transform Algorithm=\"{ExcC14n}\"/></Transforms>" +
            $"<DigestMethod Algorithm=\"{Sha256}\"/><DigestValue>{Skrot(Kanonizuj(xml, new XmlDsigExcC14NTransform()))}</DigestValue></Reference>" +
            "<Reference URI=\"#SignedProperties\" Type=\"http://uri.etsi.org/01903#SignedProperties\"><Transforms>" +
            $"<Transform Algorithm=\"{ExcC14n}\"/></Transforms>" +
            $"<DigestMethod Algorithm=\"{Sha256}\"/><DigestValue>{Skrot(Kanonizuj(wlasciwosci, new XmlDsigExcC14NTransform()))}</DigestValue></Reference>" +
            "</SignedInfo>";
        var podpis = PodpiszDane(cert, Convert.FromBase64String(c.Klucz), Kanonizuj(signedInfo, new XmlDsigC14NTransform()));
        var signature =
            $"<Signature xmlns=\"{Ds}\" Id=\"Signature\">{signedInfo}" +
            $"<SignatureValue>{Convert.ToBase64String(podpis)}</SignatureValue>" +
            $"<KeyInfo><X509Data><X509Certificate>{c.Certyfikat}</X509Certificate></X509Data></KeyInfo>" +
            $"<Object><xades:QualifyingProperties xmlns:xades=\"{Xades}\" Target=\"#Signature\">{wlasciwosci}</xades:QualifyingProperties></Object>" +
            "</Signature>";
        return xml.Insert(xml.LastIndexOf("</", StringComparison.Ordinal), signature);
    }

    private static string Skrot(byte[] dane) => Convert.ToBase64String(SHA256.HashData(dane));

    private static byte[] Kanonizuj(string xml, Transform transformata)
    {
        var doc = new XmlDocument { PreserveWhitespace = true, XmlResolver = null };
        doc.LoadXml(xml);
        transformata.LoadInput(doc);
        using var wynik = (Stream)transformata.GetOutput(typeof(Stream));
        using var ms = new MemoryStream();
        wynik.CopyTo(ms);
        return ms.ToArray();
    }
}

public sealed class KsefPoswiadczenia(string nip, string? token, CertyfikatKsef? certyfikat)
{
    public string Nip { get; } = new([.. nip.Where(char.IsDigit)]);
    public string? Token { get; } = string.IsNullOrWhiteSpace(token) ? null : token.Trim();
    public CertyfikatKsef? Certyfikat { get; } = certyfikat;

    public string? Metoda(DateTimeOffset teraz) =>
        Certyfikat is not null && KsefCertyfikat.CzyWazny(Certyfikat, teraz) ? "certyfikat"
        : Token is not null ? "token" : null;

    public string PowodBraku(DateTimeOffset teraz)
    {
        if (Certyfikat is null) return "Wgraj certyfikat KSeF albo wklej token w e-Urząd → KSeF.";
        var info = KsefCertyfikat.Opisz(Certyfikat, teraz);
        return info.Stan == "wygasl"
            ? $"Certyfikat KSeF wygasł {info.WaznyDo} — wgraj nowy w e-Urząd → KSeF."
            : $"Certyfikat KSeF zacznie działać {info.WaznyOd} — do tego czasu wklej token w e-Urząd → KSeF.";
    }

    public static async Task<KsefPoswiadczenia> Wczytaj(AppDbContext db, TaxpayerSettings u, CancellationToken ct = default) =>
        new(u.FirmaNip ?? "", u.KsefToken, await db.CertyfikatyKsef.AsNoTracking().FirstOrDefaultAsync(ct));
}

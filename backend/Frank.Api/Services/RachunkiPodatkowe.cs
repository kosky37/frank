namespace Frank.Api.Services;

public static class RachunkiPodatkowe
{
    private static readonly int[] WagiNip = [6, 5, 7, 2, 3, 4, 5, 6, 7];

    public static bool CzyNipPoprawny(string nip)
    {
        var d = new string([.. nip.Where(char.IsDigit)]);
        if (d.Length != 10) return false;
        var s = 0;
        for (var i = 0; i < 9; i++) s += (d[i] - '0') * WagiNip[i];
        var k = s % 11;
        return k < 10 && k == d[9] - '0';
    }

    /// Mikrorachunek (MF): PLkk + 10100071 + 222 + Y(2 = NIP) + NIP(10) + 00, kk = mod97 (ISO 13616).
    /// Liczony lokalnie — porównaj z generatorem na podatki.gov.pl.
    public static string Mikrorachunek(string nip)
    {
        var d = new string([.. nip.Where(char.IsDigit)]);
        if (d.Length != 10) throw new ArgumentException("NIP musi mieć 10 cyfr.", nameof(nip));
        var bban = $"101000712222{d}00"; // 8 + 3 + (1 + 10 + 2) = 24 cyfry
        var rest = 0;
        foreach (var ch in $"{bban}252100") rest = (rest * 10 + (ch - '0')) % 97;
        return $"PL{(98 - rest):D2}{bban}";
    }
}

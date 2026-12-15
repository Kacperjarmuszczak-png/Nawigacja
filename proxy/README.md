# Pośrednik PKP PLK (skład pociągu)

Aplikacja nie może pytać API PKP PLK bezpośrednio: API wymaga tajnego klucza i blokuje
zapytania ze stron internetowych. Ten mały program (Cloudflare Worker) trzyma klucz u siebie,
pyta PLK w imieniu aplikacji i oddaje jej tylko potrzebne dane: kolejność i numery wagonów,
klasy, usługi (rowery, WARS, miejsca dla niepełnosprawnych), stacje docelowe wagonów
oraz peron.

Wszystko jest darmowe. Zajmuje ok. 10 minut.

## 1. Klucz API PKP PLK

1. Wejdź na **https://pdp-api.plk-sa.pl** i wybierz **„Złóż wniosek o klucz”**.
2. Podaj imię i nazwisko, e-mail, pakiet **Basic** i zaakceptuj regulamin.
3. Potwierdź adres e-mail (link lub 8-cyfrowy kod). Bez tego wniosek zostanie usunięty po 7 dniach.
4. Poczekaj na akceptację przez PLK. Klucz przyjdzie mailem lub pokaże się po wysłaniu wniosku.

**Nie wklejaj klucza do czatu ani do kodu.** Trafi tylko do ustawień Workera (krok 3).

## 2. Konto i Worker w Cloudflare

1. Załóż darmowe konto na **https://dash.cloudflare.com/sign-up**.
2. W menu wybierz **Workers & Pages** → **Create** → **Create Worker** (szablon „Hello World”).
3. Nazwij go np. `nawigacja-pkp` i kliknij **Deploy**.
4. Kliknij **Edit code**, usuń całą zawartość i wklej kod z pliku
   [`plk-worker.js`](https://raw.githubusercontent.com/Kacperjarmuszczak-png/Nawigacja/claude/bold-galileo-nj4oo4/proxy/plk-worker.js).
   Kliknij **Deploy**.

### Albo bez wklejania kodu (polecane na telefonie)

W Workerze: **Settings** → **Builds** → **Connect** → repozytorium **Nawigacja**,
gałąź `claude/bold-galileo-nj4oo4`, **Advanced settings** → **Path**: `/proxy`.
Cloudflare sam wdraża kod po każdej zmianie w repozytorium. Plik `wrangler.toml`
ustawia też `ALLOWED_ORIGIN`.

## 3. Klucz i zabezpieczenie

W Workerze: **Settings** → **Variables and Secrets** → **Add**:

| Typ    | Nazwa            | Wartość                                     |
|--------|------------------|---------------------------------------------|
| Secret | `PLK_API_KEY`    | Twój klucz z PLK                            |
| Text   | `ALLOWED_ORIGIN` | `https://kacperjarmuszczak-png.github.io`   |

`ALLOWED_ORIGIN` sprawia, że z Twojego pośrednika może korzystać tylko Twoja aplikacja.
Dzięki temu nikt obcy nie zużyje Twojego limitu zapytań.

Zapisz (**Deploy**).

## 4. Połączenie z aplikacją

1. Skopiuj adres Workera, np. `https://nawigacja-pkp.twoja-nazwa.workers.dev`.
2. W aplikacji: **Ustawienia** → **Skład pociągów (PKP PLK)** → wklej adres → **Sprawdź**.
3. Gdy pojawi się „✓ Pośrednik działa”, w szczegółach każdego połączenia kolejowego
   zobaczysz skład pociągu.

## Limity i ograniczenia

- Pakiet Basic: 100 zapytań na godzinę i 1000 na dobę. Pośrednik zapamiętuje odpowiedzi:
  stacje na 7 dni, rozkład ze składem na 6 godzin, dane na żywo na 1 minutę.
  Jedno sprawdzenie pociągu to zwykle 2–4 zapytania do PLK.
- PLK podaje **kolejność wagonów w składzie**, ale nie sektor peronu, w którym stanie wagon,
  ani to, z której strony peronu wjedzie czoło pociągu.
- Składy publikują przewoźnicy. Dla części pociągów (zwłaszcza regionalnych) może ich nie być.

## Sprawdzenie ręczne

```
https://nawigacja-pkp.twoja-nazwa.workers.dev/health
https://nawigacja-pkp.twoja-nazwa.workers.dev/composition?number=56120&date=2026-12-15&from=Warszawa%20Centralna&to=Ostr%C3%B3w%20Wielkopolski
```

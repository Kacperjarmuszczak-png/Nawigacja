# Nawigacja

Minimalistyczna nawigacja w stylu Apple: aplikacja webowa (PWA), którą można dodać do ekranu głównego iPhone'a.

**Aplikacja:** https://kacperjarmuszczak-png.github.io/Nawigacja/

- **Mapa:** MapLibre + OpenStreetMap (dane OpenFreeMap, własny kolorowy styl nocny z budynkami 3D i ikonami miejsc; zapasowo CARTO)
- **Ekran startowy w stylu szkła iOS:** wyszukiwarka, Ulubione (Dom, Praca, własne) z czasem dojazdu, Ostatnie, pogoda (Open-Meteo), przełącznik 3D
- **Planer Skąd → Dokąd** z trybami: Komunikacja, Auto, Rower, Pieszo
- **Komunikacja miejska:** Transitous (rozkłady GTFS, m.in. ZTM Warszawa) z filtrem Tramwaj / Autobus / Metro / Kolej, wyborem godziny odjazdu lub przyjazdu, listą połączeń, osią czasu z przystankami i prowadzeniem („Wsiądź do 17”, „Wysiądź za 2 przystanki”)
- **Wyszukiwanie:** Nominatim · **Trasy drogowe:** OSRM (auto, rower, pieszo)
- **Widok Fokus:** ciemny ekran ze świecącą trasą w perspektywie, nazwą ulicy i paskiem dystansu do manewru
- **Widok Mapa 3D:** mapa podążająca za kierunkiem jazdy
- Komunikaty głosowe po polsku, zmiana trasy po zjechaniu z drogi, blokada wygaszania ekranu
- Tryb **Symulacja** (1×/3×/10×) do testowania bez wychodzenia z domu
- Kolor akcentu do wyboru (pomarańczowy, fioletowy, niebieski, zielony, różowy)
- Długie przytrzymanie na mapie ustawia cel w tym miejscu

## Uruchomienie lokalne

```bash
python3 -m http.server 8080
# otwórz http://localhost:8080
```

GPS w przeglądarce wymaga HTTPS (lub `localhost`). Na telefonie najprościej hostować przez GitHub Pages / Netlify / Vercel,
otworzyć w Safari i wybrać **Udostępnij → Do ekranu początkowego**.

## Uwaga

Publiczne serwery OSRM i Nominatim mają limity i służą do użytku osobistego / testów.

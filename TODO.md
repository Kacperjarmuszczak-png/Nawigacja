# Do zrobienia

## Skład pociągów (PKP PLK) – czeka na klucz
- [x] Pośrednik `proxy/plk-worker.js` wdrożony na Cloudflare: `https://nawigacja-pkp.kacperjarmuszczak.workers.dev`
      (Worker połączony z GitHubem, Path `/proxy`, wdraża się sam po każdej zmianie)
- [x] Adres pośrednika wpisany w aplikacji (Ustawienia → Skład pociągów)
- [x] Wniosek o klucz API wysłany do PKP PLK
- [ ] Potwierdzić e-mail od PLK i poczekać na akceptację klucza
- [ ] Dodać klucz w Cloudflare: Settings → Variables and Secrets → Secret `PLK_API_KEY`
- [ ] Sprawdzić na prawdziwym pociągu: format numerów, klas i usług wagonów
- [ ] Sprawdzić na prawdziwej stacji perony z PLK na tablicy odjazdów (`/platforms`, dopasowanie w `js/extras.js` → `plkMatch`)
- [ ] Sprawdzić treść utrudnień PLK (`/disruptions`) w planie podróży i na tablicy
      (rozpoznawanie klas w `js/extras.js` → `wagonKind`, dopasowanie pociągu w `proxy/plk-worker.js`)

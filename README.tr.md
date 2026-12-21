<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/klavoz-logo-dark.svg">
    <img src="docs/assets/klavoz-logo.svg" alt="Klavoz" height="72">
  </picture>
</h1>

[English](README.md) · **Türkçe** · [简体中文](README.zh-CN.md)

[![CI](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml/badge.svg)](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml)

**Nasıl yapılacağını sor, Klavoz kendi ekranında adım adım göstersin.**

Klavoz, uygulama içi ürün turlarını bir dil modeliyle canlı yazar. Kullanıcı "Bunu nasıl yaparım?" diye sorunca o an
bulunduğu ekranı okur, sıradaki tek adımı gösterir, kullanıcının yapmasını bekler ve ekranı yeniden okur. Kimse tur yazmaz,
kimse tur bakımı yapmaz. Adımlarda kullanıcının kendi verisi geçer ("order-api bağlantını seç").

Web uygulamaları (React, Vue, Angular, Svelte ya da hiçbiri) ve React Native uygulamaları (beta, Android) için.

**[klavoz.milvasoft.com/tr](https://klavoz.milvasoft.com/tr)**: sayfanın kendisine sor, sana etrafı göstersin.

## Nasıl görünüyor

Her biri canlı modelle (Claude Haiku 5.5), kesintisiz tek çekim. İlk ikisi [demo uygulamasında](apps/demo) çekildi.

**Uygulamanın sohbetinde:** iki soru, iki tur. ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4))

[![Kullanıcı nasıl kişi ekleyeceğini ve verisini nereden dışa aktaracağını soruyor; Klavoz her adımı ekranda gösteriyor](docs/assets/demo-chat.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4)

**[Chrome eklentisiyle](apps/extension):** sunucuya bağlan, kod değiştirmeden bir sitede tur dene, bir hedef kaydet ve yeniden oynat. ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4))

[![Klavoz yan paneli bir tur başlatıyor, üç adım kaydediyor ve yeniden oynatıyor](docs/assets/demo-extension.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4)

**Mobilde:** bir React Native uygulaması olan [Dump](https://dumpapp.io) içinde, uygulamanın kendi renkleriyle bir tur.
[`@klavoz/react-native`](packages/react-native) paketinin (beta, Android) prototipiyle çekildi. ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4))

[![Telefonda kullanıcı koyu moda nasıl geçeceğini soruyor; Klavoz profil, ayarlar ve görünüm üzerinden götürüyor](docs/assets/demo-mobile.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4)

## Neden

- **Senaryo değil, canlı:** gerçek ekrana bakarak her seferinde tek adım. Kullanıcı başka yere saparsa tur onu takip eder.
- **Tasarımı gereği güvenli:** alanlara yazılanlar tarayıcıdan veya telefondan hiç çıkmaz (yalnızca dolu mu boş mu bilgisi gider).
  Etiketlerdeki e-postalar, uzun numaralar, kimlikler ve token'lar maskelenir. Düğme ve başlıklarda görünen isimler maskelenmez;
  o bölümleri `ignore` ile dışarıda bırak. Model yalnızca ekranda olan öğeleri gösterebilir. Kendi maskelemen bunun üstüne çalışır,
  `preview()` ne gönderileceğini gösterir.
- **Gösterir ya da senin yerine yapar:** "benim yerime yap" modunda Klavoz adımları kendisi, izlenebilecek hızda tıklar. Değerleri
  yine kullanıcı yazar; silen, ödeyen, gönderen ya da yayınlayan adımları da yine kullanıcı yapar.
- **Ne zaman bir insana devredeceğini bilir:** yarım kalan tur, hedef ve adımlarla birlikte "Destek ekibine yaz" önerir; bu, yardım
  masana ya da bir webhook'a gider. `assist` açıkken, biri aynı yere tekrar tekrar tıklarsa ya da aynı hatayı görürse yardım önerir.
- **Arayüzünün nerede kafa karıştırdığını söyler:** turu hedefe varmayan sorular, kullanıcıların durduğu sayfayla birlikte.
  Ayrıca her maddesi bir tur başlatan bir "yenilikler" kartı.
- **Ekranda olmayanı da bulur:** kodunun yanındaki küçük bir harita, başka sayfalarda, sekmelerde ve menülerde ne olduğunu
  anlatır (web).
- **AI ile yazılan koda uygun:** bir [ajan skill'i](skills/klavoz), kodlama ajanın çalışırken yeni arayüzü etiketler ve haritayı
  güncel tutar. [`klavoz-scan`](packages/scan) de var olan bir uygulamanın ilk haritasını yazar.
- **Her sohbete uyar:** model ayarları olan hazır bir sohbet bileşeni (web), kendi LLM'in için `show_me` aracı ya da sohbetinin
  yanında tek bir "Göster" düğmesi.
- **Her modelle çalışır:** Anthropic, OpenAI, Gemini, Azure OpenAI, Amazon Bedrock, Mistral, Groq, DeepSeek, xAI, OpenRouter ve
  [daha fazlası](packages/server#models-and-providers) için yalnızca bir anahtar yeter. OpenAI uyumlu başka sunucular, yerel
  modeller (Ollama, LM Studio, vLLM) ve geliştirme için sahte model de kullanılabilir.
- **Uygulamana benzer:** tur senin renklerini, köşelerini ve yazı tipini alır. CSS değişkenleri de verebilirsin, böylece koyu
  moduna uyar. [Tema](docs/integration.md#make-it-look-like-your-app).
- **Kullanıldıkça ucuzlar:** bir kullanıcıyı hedefe götüren adımlar, sonrakine model çağrılmadan gösterilir. Bu, uygulamanın her
  sürümü için ayrı tutulur. [Maliyet](packages/server/README.md#cost).
- **Rehberdir, sohbet botu değil:** hazır sohbet yalnızca uygulaman hakkında yardım eder, başka her şeyi geri çevirir.
- **Kendi sunucunda çalışır:** tek bir Node sunucusu (`npx @klavoz/server` veya Docker). Barındırılan sürüm, [Klavoz Cloud](apps/cloud), yolda.
- **Gerçek turlarla test edilir:** her değişiklikte simüle kullanıcılar demoda [15 hedefi](apps/eval) dener; Claude Haiku 5.5 15'ine de ulaşıyor.
- **Hızlı ve küçük:** Claude Haiku 5.5 ile adım başına yaklaşık 1-2 saniye model süresi; simüle kullanıcılarla ölçüldü.

## Paketler

| Paket | Ne işe yarar |
|---|---|
| [`klavoz`](packages/core) | Tarayıcı motoru: ekran okuma, tur döngüsü, vurgu ve baloncuk, arayüzsüz sohbet istemcisi, `<script>` sürümü. |
| [`@klavoz/react`](packages/react) | `KlavozProvider`, `useKlavoz`, `<KlavozChat>`, `<ShowMeButton>`. |
| [`@klavoz/vue`](packages/vue), [`@klavoz/angular`](packages/angular), [`@klavoz/svelte`](packages/svelte) | Aynısı Vue 3, Angular 21+ ve Svelte 5 için: kurulum, sohbet ve Göster düğmesi. |
| [`@klavoz/react-native`](packages/react-native) | Beta, Android: React Native uygulamaları için tur motoru, vurgu, baloncuk ve soru düğmesi. |
| [`@klavoz/server`](packages/server) | Tur ve sohbet uçları, model sağlayıcıları, istatistikler, CLI ve Docker. |
| [`@klavoz/protocol`](packages/protocol) | Ortak sözleşme: tipler, adım istemi ve ayrıştırıcısı, `show_me` araç tanımları. |
| [`@klavoz/scan`](packages/scan) | `klavoz-scan`: uygulamanı ekransız Chrome'da açar ve riskli hiçbir şeye tıklamadan ilk `klavoz.map.json`'u yazar. |
| [Python](adapters/python), [.NET](adapters/dotnet) | Python (ASGI, FastAPI) veya ASP.NET Core arka ucu için sunucu; aynı uçlar, aynı istemler. |
| [Chrome eklentisi](apps/extension) | Uygulamanın sahibi için: Klavoz'u kod yazmadan dene, etiket ve hedef kaydet, turları izle. |
| [Ajan skill'i](skills/klavoz) | Kodlama ajanları için: Klavoz'un yol gösterebileceği arayüzler yaz. |
| [Klavoz Cloud](apps/cloud) | Birçok uygulama için barındırılan sunucu: projeler, anahtarlar, kotalar, kullanım, kendi model anahtarın, konsol. Henüz yayında değil. |
| [Değerlendirme](apps/eval) | Demoda simüle kullanıcılarla gerçek turlar, hedef başına puanlanır; CI'da çalışır. |
| [Demo](apps/demo) | Yukarıdakilerin hepsini kullanan küçük bir CRM; API anahtarı olmadan çalışır. |

## Hızlı başlangıç

```bash
# 1. Sunucu (sahte model; gerçeği için: ANTHROPIC_API_KEY=... ya da başka bir sağlayıcının anahtarı ve KLAVOZ_MODELS)
KLAVOZ_MOCK=1 npx @klavoz/server --port 8787
```

```tsx
// 2. React uygulaman
import { KlavozProvider, KlavozChat } from '@klavoz/react'

export function App() {
  return (
    <KlavozProvider server="http://localhost:8787">
      <YourApp />
      <KlavozChat variant="floating" title="Yardım" suggestions={['Nasıl kişi eklerim?']} />
    </KlavozProvider>
  )
}
```

Vue, Angular veya Svelte: aynısı [`@klavoz/vue`](packages/vue), [`@klavoz/angular`](packages/angular) veya [`@klavoz/svelte`](packages/svelte) ile. Çatı yok mu? Tek etiket yeter:

```html
<script src="https://unpkg.com/klavoz/dist/klavoz.iife.js" data-server="http://localhost:8787" data-launcher></script>
```

React Native (beta, Android) için `npm install @klavoz/react-native@beta` çalıştır ve uygulamayı sar. "Nasıl yaparım?" diye soran
düğme içinde gelir:

```tsx
import { KlavozProvider } from '@klavoz/react-native'

<KlavozProvider server="https://klavoz.example.com" route={usePathname()} appVersion={version}>
  <YourApp />
</KlavozProvider>
```

Modaller, seçenekler ve neyle test edildiği [kendi README'sinde](packages/react-native/README.md).

Web'de önemli öğelere birkaç etiket ekleyerek modele yardım et (zorunlu değil ama çok daha güvenilir sonuç verir):

```html
<a href="/contacts" data-tour="nav-contacts">Kişiler</a>
<button data-tour="contact-new">Yeni kişi</button>
<div data-tour-state="unsaved" hidden>Kaydedilmemiş değişiklikler</div>
```

Var olan sohbetini kullanmak, Klavoz'a uygulamanı anlatmak, gereksinimler API'si ve turları ölçmek için
[docs/integration.md](docs/integration.md) belgesine bak (İngilizce).

## Sunucu

Klavoz iki parçadan oluşur. Uygulamandaki SDK ekranı okur ve turu çizer. Sunucu ise uygulama ile model arasında duran küçük bir HTTP
API'sidir: uygulama ona soruyu ve ekrandaki öğeleri gönderir, o da sıradaki tek adımla yanıt verir.

```
uygulaman  ──  soru + ekrandaki öğeler  ──▶  Klavoz sunucusu  ──▶  model (Claude, GPT, Gemini, Ollama...)
           ◀──    "Ayarlar'a dokun"     ──
```

Sunucunun görevi model anahtarını uygulamanın dışında tutmak, uygulamanın ne olduğunu bilmek, istekleri sınırlamak, bilinen adımları
model olmadan tekrarlamak, turları ve maliyeti saymaktır. Veritabanı gerekmez: öğrendiklerini bellekte tutar; istersen bir dosyada,
birden çok sunucu için de Redis'te tutabilir ([depolama](packages/server/README.md#store)).

Uygulamanı `klavoz.config.json` içinde anlat:

```json
{
  "app": { "name": "Acme CRM", "description": "Bir CRM. Yan menüde Kişiler, Fırsatlar ve Ayarlar var." },
  "keys": { "public": ["acik-anahtar"], "admin": ["istatistikler-icin-gizli-anahtar"] },
  "allowedOrigins": ["https://app.example.com"]
}
```

Node ile çalıştır:

```bash
ANTHROPIC_API_KEY=... npx @klavoz/server --config klavoz.config.json --port 8787
```

ya da bu deponun bir kopyasından Docker ile:

```bash
docker build -f packages/server/Dockerfile -t klavoz-server .
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json klavoz-server
```

Çalışıp çalışmadığını `http://localhost:8787/health` söyler. Sonra adresini ve açık (public) anahtarı SDK'ya ver. Zaten bir Node
sunucun varsa [onun içinde de çalışabilir](packages/server/README.md#in-your-own-server) (Express, Next.js, Hono). Geri kalan her şey
[sunucunun README'sinde](packages/server/README.md) (İngilizce).

## Demoyu çalıştır

```bash
pnpm install
pnpm build
pnpm demo   # http://localhost:5173, sahte sunucu :8787 portunda
```

## Lisans

Apache-2.0. [Milvasoft](https://milvasoft.com) tarafından geliştirildi.

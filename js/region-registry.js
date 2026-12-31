(function (root) {
  "use strict";

  const DEFAULT_REGION_ID = "almaty-main";
  const REGION_STORAGE_KEY = "alatau.region";
  const REGION_ID_RE = /^[a-z0-9-]+$/i;

  const DEFAULT_TILE_TEMPLATE =
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

  function makePlaceholderPaths(id) {
    const base = "./regions/" + id + "/";
    return Object.freeze({
      heights: base + "heights.bin",
      heights1s: base + "terraform/heights-1arcsec.bin.gz",
      horizonEast: base + "terraform/horizon-east-15km.bin.gz",
      aoShadow: base + "terraform/ao-shadow.png",
      surfaceMasks: base + "terraform/surface-masks.png",
      biomeAtlas: base + "terraform/biome-atlas.webp",
      satellite4k: base + "terraform/satellite-4k.webp",
      detailRock: base + "terraform/detail-rock.webp",
      detailScree: base + "terraform/detail-scree.webp",
      detailSnow: base + "terraform/detail-snow.webp",
      detailForest: base + "terraform/detail-forest.webp",
      cartographiaCurrent: base + "data/cartographia/current.json",
      pathfinderCurrent: base + "data/pathfinder/current.json",
      reconciliation: base + "data/reconciliation/atlas-reconciliation.json",
      summitTracks: base + "data/summit-tracks.json",
      demSource: base + "dem-source.json",
      satelliteSource: base + "satellite-source.json",
      peakCredits: base + "peaks/credits.json",
      offlineManifest: base + "manifest.json",
    });
  }

  function makeTileConfig(overrides) {
    return Object.freeze({
      enabled: true,
      urlTemplate: DEFAULT_TILE_TEMPLATE,
      minZoom: 12,
      maxZoom: 17,
      maxTiles: 256,
      attribution: "Tiles © Esri — World Imagery, Maxar, Earthstar Geographics",
      attributionUrl: "https://www.esri.com/",
      ...(overrides || {}),
    });
  }

  const COUNTRIES = Object.freeze({
    kz: Object.freeze({ code: "kz", flag: "🇰🇿", ru: "Казахстан", en: "Kazakhstan", kk: "Қазақстан" }),
    kg: Object.freeze({ code: "kg", flag: "🇰🇬", ru: "Кыргызстан", en: "Kyrgyzstan", kk: "Қырғызстан" }),
    uz: Object.freeze({ code: "uz", flag: "🇺🇿", ru: "Узбекистан", en: "Uzbekistan", kk: "Өзбекстан" }),
    tj: Object.freeze({ code: "tj", flag: "🇹🇯", ru: "Таджикистан", en: "Tajikistan", kk: "Тәжікстан" }),
    ru: Object.freeze({ code: "ru", flag: "🇷🇺", ru: "Россия", en: "Russia", kk: "Ресей" }),
    ge: Object.freeze({ code: "ge", flag: "🇬🇪", ru: "Грузия", en: "Georgia", kk: "Грузия" }),
    cn: Object.freeze({ code: "cn", flag: "🇨🇳", ru: "Китай", en: "China", kk: "Қытай" }),
    pk: Object.freeze({ code: "pk", flag: "🇵🇰", ru: "Пакистан", en: "Pakistan", kk: "Пәкістан" }),
    np: Object.freeze({ code: "np", flag: "🇳🇵", ru: "Непал", en: "Nepal", kk: "Непал" }),
    in: Object.freeze({ code: "in", flag: "🇮🇳", ru: "Индия", en: "India", kk: "Үндістан" }),
    jp: Object.freeze({ code: "jp", flag: "🇯🇵", ru: "Япония", en: "Japan", kk: "Жапония" }),
    ir: Object.freeze({ code: "ir", flag: "🇮🇷", ru: "Иран", en: "Iran", kk: "Иран" }),
  });

  function countryCodeToFlag(code) {
    const c = String(code || "").trim().toLowerCase();
    if (!/^[a-z]{2}$/.test(c)) return "";
    return String.fromCodePoint(
      0x1f1e6 + (c.charCodeAt(0) - 97),
      0x1f1e6 + (c.charCodeAt(1) - 97)
    );
  }

  const REGIONS = Object.freeze({
    "almaty-main": Object.freeze({
      id: "almaty-main",
      country: Object.freeze(["kz", "kg"]),
      status: "ready",
      bounds: Object.freeze({
        west: 76.5,
        east: 77.6,
        south: 42.75,
        north: 43.35,
      }),
      base: 704,
      maxElevation: 4979,
      areaKm2: 5970,
      estimatedOfflineMb: 52,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2641,
        ny1s: 1441,
      }),
      horizonEast: Object.freeze({
        west: 77.6,
        east: 77.785,
        south: 42.75,
        north: 43.35,
        nx: 223,
        ny: 457,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([76.7, 76.9, 77.1, 77.3, 77.5]),
        lat: Object.freeze([42.8, 43.0, 43.2]),
      }),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Горы Алматы",
          range: "Заилийский Алатау",
          locationLabel: "Алматы, Казахстан / Кыргызстан",
          description:
            "Центральный хребет, пик Талгар, Медеу, Шымбулак, Большое Алматинское озеро и Каскелен.",
        }),
        en: Object.freeze({
          title: "Almaty Mountains",
          range: "Zailiysky Alatau",
          locationLabel: "Almaty, Kazakhstan / Kyrgyzstan",
          description:
            "Central ridge, Talgar Peak, Medeu, Shymbulak, Big Almaty Lake, and Kaskelen.",
        }),
        kk: Object.freeze({
          title: "Алматы таулары",
          range: "Іле Алатауы",
          locationLabel: "Алматы, Қазақстан / Қырғызстан",
          description:
            "Орталық жота, Талғар шыңы, Медеу, Шымбұлақ, Үлкен Алматы көлі және Қаскелең.",
        }),
      }),
      paths: Object.freeze({
        heights: "./assets/heights.bin",
        heights1s: "./assets/terraform/heights-1arcsec.bin.gz",
        horizonEast: "./assets/terraform/horizon-east-15km.bin.gz",
        aoShadow: "./assets/terraform/ao-shadow.png",
        surfaceMasks: "./assets/terraform/surface-masks.png",
        biomeAtlas: "./assets/terraform/biome-atlas.webp",
        satellite4k: "./assets/terraform/satellite-4k.webp",
        detailRock: "./assets/terraform/detail-rock.webp",
        detailScree: "./assets/terraform/detail-scree.webp",
        detailSnow: "./assets/terraform/detail-snow.webp",
        detailForest: "./assets/terraform/detail-forest.webp",
        cartographiaCurrent: "./data/cartographia/current.json",
        pathfinderCurrent: "./data/pathfinder/current.json",
        reconciliation: "./data/reconciliation/atlas-reconciliation.json",
        summitTracks: "./assets/data/summit-tracks.json",
        demSource: "./assets/dem-source.json",
        satelliteSource: "./assets/satellite-source.json",
        peakCredits: "./assets/peaks/credits.json",
        offlineManifest: "./assets-manifest.json",
      }),
    }),

    "kolsay-kaindy": Object.freeze({
      id: "kolsay-kaindy",
      country: Object.freeze(["kz", "kg"]),
      status: "ready",
      bounds: Object.freeze({
        west: 78.1,
        east: 78.75,
        south: 42.8,
        north: 43.15,
      }),
      base: 1277,
      maxElevation: 4014,
      areaKm2: 2100,
      estimatedOfflineMb: 12,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1561,
        ny1s: 841,
      }),
      horizonEast: Object.freeze({
        west: 78.75,
        east: 78.92,
        south: 42.8,
        north: 43.15,
        nx: 205,
        ny: 281,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([78.2, 78.4, 78.6]),
        lat: Object.freeze([42.9, 43.0, 43.1]),
      }),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Кольсай и Каинды",
          range: "Кунгей Алатау",
          locationLabel: "Саты, Казахстан / Кыргызстан",
          description:
            "Каскад Кольсайских озёр, затопленный лес Каинды и тропы хребта Кунгей Алатау.",
        }),
        en: Object.freeze({
          title: "Kolsay & Kaindy",
          range: "Kungey Alatau",
          locationLabel: "Saty, Kazakhstan / Kyrgyzstan",
          description:
            "Cascade of Kolsay Lakes, the sunken forest of Kaindy, and Kungey Alatau trails.",
        }),
        kk: Object.freeze({
          title: "Көлсай және Қайыңды",
          range: "Күнгей Алатау",
          locationLabel: "Саты, Қазақстан / Қырғызстан",
          description:
            "Көлсай көлдерінің каскады, Қайыңды су асты орманы және Күнгей Алатау соқпақтары.",
        }),
      }),
      paths: makePlaceholderPaths("kolsay-kaindy"),
    }),

    "khan-tengri": Object.freeze({
      id: "khan-tengri",
      country: Object.freeze(["kz", "kg", "cn"]),
      status: "ready",
      bounds: Object.freeze({
        west: 79.6,
        east: 80.6,
        south: 41.9,
        north: 42.45,
      }),
      base: 2400,
      maxElevation: 7439,
      areaKm2: 5050,
      estimatedOfflineMb: 18,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2401,
        ny1s: 1321,
        offsetM: 1500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 80.6,
        east: 80.78,
        south: 41.9,
        north: 42.45,
        nx: 217,
        ny: 421,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([79.8, 80.0, 80.2, 80.4]),
        lat: Object.freeze([42.0, 42.2, 42.4]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/274275911",
          badge: Object.freeze({
            ru: "Высшая точка",
            en: "Highest peak",
            kk: "Ең биік шың",
          }),
        }),
        Object.freeze({
          id: "osm:node/2117690354",
          badge: Object.freeze({
            ru: "Главная вершина",
            en: "Iconic peak",
            kk: "Басты шың",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Хан-Тенгри и Победа",
          range: "Центральный Тянь-Шань",
          locationLabel: "Иныльчек, Казахстан / Кыргызстан / Китай",
          description:
            "Высочайший узел Тянь-Шаня: ледник Иныльчек, Хан-Тенгри (7 010 м) и пик Победы (7 439 м).",
        }),
        en: Object.freeze({
          title: "Khan Tengri & Pobeda",
          range: "Central Tian Shan",
          locationLabel: "Enylchek, Kazakhstan / Kyrgyzstan / China",
          description:
            "Highest massif of the Tian Shan: Inylchek Glacier, Khan Tengri (7,010 m), and Jengish Chokusu (7,439 m).",
        }),
        kk: Object.freeze({
          title: "Хан Тәңірі және Жеңіс",
          range: "Орталық Тянь-Шань",
          locationLabel: "Еңілшек, Қазақстан / Қырғызстан / Қытай",
          description:
            "Тянь-Шаньның ең биік торабы: Еңілшек мұздығы, Хан Тәңірі (7 010 м) және Жеңіс шыңы (7 439 м).",
        }),
      }),
      paths: makePlaceholderPaths("khan-tengri"),
    }),

    "jungar-main": Object.freeze({
      id: "jungar-main",
      country: Object.freeze(["kz", "cn"]),
      status: "ready",
      bounds: Object.freeze({
        west: 78.9,
        east: 80.45,
        south: 44.55,
        north: 45.1,
      }),
      base: 1195,
      maxElevation: 4622,
      areaKm2: 7460,
      estimatedOfflineMb: 19,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2791,
        ny1s: 1321,
      }),
      horizonEast: Object.freeze({
        west: 80.45,
        east: 80.63,
        south: 44.55,
        north: 45.1,
        nx: 217,
        ny: 421,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([79.1, 79.4, 79.7, 80.0, 80.3]),
        lat: Object.freeze([44.65, 44.85, 45.05]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/2117714106",
          badge: Object.freeze({
            ru: "Высшая точка",
            en: "Highest peak",
            kk: "Ең биік шың",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Джунгарский Алатау",
          range: "Бесбакан · Бурхан-Булак · Кора",
          locationLabel: "Текели, Казахстан / Китай",
          description:
            "Ущелье Кора, водопад Бурхан-Булак и высочайшая точка хребта — пик Бесбакан / Семёнова-Тянь-Шанского (4 622 м).",
        }),
        en: Object.freeze({
          title: "Jungar Alatau",
          range: "Besbakan · Burkhan-Bulak · Kora",
          locationLabel: "Tekeli, Kazakhstan / China",
          description:
            "Kora Gorge, Burkhan-Bulak waterfall, and the highest summit — Besbakan / Semyonov-Tyan-Shanskiy Peak (4,622 m).",
        }),
        kk: Object.freeze({
          title: "Жетісу Алатауы",
          range: "Бесбақан · Бұрханбұлақ · Қора",
          locationLabel: "Текелі, Қазақстан / Қытай",
          description:
            "Қора шатқалы, Бұрханбұлақ сарқырамасы және жотаның ең биік нүктесі — Бесбақан / Семёнов-Тянь-Шанский шыңы (4 622 м).",
        }),
      }),
      paths: makePlaceholderPaths("jungar-main"),
    }),

    "ala-archa": Object.freeze({
      id: "ala-archa",
      country: "kg",
      status: "ready",
      bounds: Object.freeze({
        west: 74.05,
        east: 75.05,
        south: 42.25,
        north: 42.93,
      }),
      base: 643,
      maxElevation: 4895,
      areaKm2: 6190,
      estimatedOfflineMb: 27,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2401,
        ny1s: 1633,
        offsetM: 500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 75.05,
        east: 75.23,
        south: 42.25,
        north: 42.93,
        nx: 217,
        ny: 521,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([74.2, 74.4, 74.6, 74.8, 75.0]),
        lat: Object.freeze([42.3, 42.5, 42.7, 42.9]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/3345999243",
          badge: Object.freeze({
            ru: "Высшая точка",
            en: "Highest peak",
            kk: "Ең биік шың",
          }),
        }),
        Object.freeze({
          id: "osm:node/3346060521",
          badge: Object.freeze({
            ru: "Главная вершина",
            en: "Iconic peak",
            kk: "Басты шың",
          }),
        }),
        Object.freeze({
          id: "osm:node/3346060493",
          badge: Object.freeze({
            ru: "Альпинистский символ",
            en: "Alpine classic",
            kk: "Альпинизм символы",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Ала-Арча",
          range: "Кыргызский хребет · Бишкек",
          locationLabel: "Ала-Арча, Кыргызстан",
          description:
            "Кыргызский хребет: ущелья Ала-Арча, Аламедин, Чункурчак, Ысык-Ата и Белогорка, пики Семёнова-Тян-Шанского (4 895 м), Корона, Свободная Корея, хижина Рацека и водопад Ак-Сай.",
        }),
        en: Object.freeze({
          title: "Ala-Archa",
          range: "Kyrgyz Range · Bishkek",
          locationLabel: "Ala-Archa, Kyrgyzstan",
          description:
            "Kyrgyz Range: Ala-Archa, Alamedin, Chunkurchak, Issyk-Ata, and Belogorka gorges, Semyonov-Tyan-Shanskiy (4,895 m), Korona, Free Korea peaks, Ratsek Hut, and Ak-Sai Waterfall.",
        }),
        kk: Object.freeze({
          title: "Ала-Арша",
          range: "Қырғыз жотасы · Бішкек",
          locationLabel: "Ала-Арша, Қырғызстан",
          description:
            "Қырғыз жотасы: Ала-Арша, Аламедин, Шұңқыршақ, Ысық-Ата және Белогорка шатқалдары, Семёнов-Тянь-Шанский (4 895 м), Корона, Еркін Корея шыңдары, Рацек лашығы және Ақсай сарқырамасы.",
        }),
      }),
      paths: makePlaceholderPaths("ala-archa"),
    }),

    "lenin-peak": Object.freeze({
      id: "lenin-peak",
      country: Object.freeze(["kg", "tj"]),
      status: "ready",
      bounds: Object.freeze({
        west: 72.4,
        east: 73.45,
        south: 39.15,
        north: 39.83,
      }),
      base: 2609,
      maxElevation: 7134,
      areaKm2: 6820,
      estimatedOfflineMb: 18,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2521,
        ny1s: 1633,
        offsetM: 1500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 73.45,
        east: 73.63,
        south: 39.15,
        north: 39.83,
        nx: 217,
        ny: 521,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([72.5, 72.7, 72.9, 73.1, 73.3]),
        lat: Object.freeze([39.2, 39.4, 39.6, 39.8]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/349008747",
          badge: Object.freeze({
            ru: "Высшая точка · 7 134 м",
            en: "Highest peak · 7,134 m",
            kk: "Ең биік шың · 7 134 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1049248544",
          badge: Object.freeze({
            ru: "Классический маршрут",
            en: "Classic route",
            kk: "Классикалық бағыт",
          }),
        }),
        Object.freeze({
          id: "osm:way/235890498",
          badge: Object.freeze({
            ru: "Озёра и базовый лагерь",
            en: "Lakes & base camp",
            kk: "Көлдер мен базалық лагерь",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Пик Ленина",
          range: "Заалайский хребет · Памир",
          locationLabel: "Алайская долина, Кыргызстан / Таджикистан",
          description:
            "Семитысячник пик Ленина / Абу Али ибн Сины (7 134 м), пики Раздельная, Дзержинского, Октябрьский и Юхина, базовый лагерь Ачик-Таш, озеро Тулпар-Кёль, Сары-Могол, Сары-Таш и перевал Кызыл-Арт.",
        }),
        en: Object.freeze({
          title: "Lenin Peak",
          range: "Trans-Alay Range · Pamir",
          locationLabel: "Alay Valley, Kyrgyzstan / Tajikistan",
          description:
            "7,134 m Lenin / Ibn Sina Peak, Razdelnaya, Dzerzhinsky, Oktyabrsky, and Yukhin peaks, Achik-Tash Base Camp, Tulpar-Kol Lakes, Sary-Mogol, Sary-Tash, and Kyzyl-Art Pass.",
        }),
        kk: Object.freeze({
          title: "Ленин шыңы",
          range: "Алай арты жотасы · Памир",
          locationLabel: "Алай аңғары, Қырғызстан / Тәжікстан",
          description:
            "7 134 м Ленин / Ибн Сина шыңы, Раздельная, Дзержинский, Октябрь және Юхин шыңдары, Ашық-Таш базалық лагері, Тұлпар-Көл көлі, Сары-Могол, Сары-Таш және Қызыл-Арт асуы.",
        }),
      }),
      paths: makePlaceholderPaths("lenin-peak"),
    }),

    "pamir-central": Object.freeze({
      id: "pamir-central",
      country: "tj",
      status: "ready",
      bounds: Object.freeze({
        west: 71.75,
        east: 72.25,
        south: 38.8,
        north: 39.2,
      }),
      base: 2223,
      maxElevation: 7495,
      areaKm2: 1924,
      estimatedOfflineMb: 11,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1201,
        ny1s: 961,
        offsetM: 1500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 72.25,
        east: 72.43,
        south: 38.8,
        north: 39.2,
        nx: 217,
        ny: 305,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([71.8, 71.9, 72.0, 72.1, 72.2]),
        lat: Object.freeze([38.9, 39.0, 39.1]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/2501236146",
          badge: Object.freeze({
            ru: "Высшая точка · 7 495 м",
            en: "Highest peak · 7,495 m",
            kk: "Ең биік шың · 7 495 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3986092540",
          badge: Object.freeze({
            ru: "Семитысячник · 7 105 м",
            en: "7,000 m peak · 7,105 m",
            kk: "Жетімыңдық · 7 105 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3148834712",
          badge: Object.freeze({
            ru: "Базовый лагерь",
            en: "Base camp",
            kk: "Базалық лагерь",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Центральный Памир",
          range: "Пики Сомони и Корженевской",
          locationLabel: "Центральный Памир, Таджикистан",
          description:
            "Высшие семитысячники Памира: пик Исмоила Сомони (7 495 м), пик Корженевской (7 105 м), поляна Москвина, ледник Фортамбек и Памирское фирновое плато.",
        }),
        en: Object.freeze({
          title: "Central Pamir",
          range: "Somoni & Korzhenevskaya Peaks",
          locationLabel: "Central Pamir, Tajikistan",
          description:
            "Highest 7,000-meter peaks of the Pamirs: Ismoil Somoni Peak (7,495 m), Korzhenevskaya Peak (7,105 m), Moskvina Meadow, Fortambek Glacier, and the Pamir Firn Plateau.",
        }),
        kk: Object.freeze({
          title: "Орталық Памир",
          range: "Сомони және Корженевская шыңдары",
          locationLabel: "Орталық Памир, Тәжікстан",
          description:
            "Памирдің ең биік жетімыңдықтары: Исмоил Сомони шыңы (7 495 м), Корженевская шыңы (7 105 м), Москвин алаңы, Фортамбек мұздығы және Памир фирн үстірті.",
        }),
      }),
      paths: makePlaceholderPaths("pamir-central"),
    }),

    "fann-mountains": Object.freeze({
      id: "fann-mountains",
      country: Object.freeze(["tj", "uz"]),
      status: "ready",
      bounds: Object.freeze({
        west: 67.75,
        east: 68.55,
        south: 38.95,
        north: 39.42,
      }),
      base: 1101,
      maxElevation: 5489,
      areaKm2: 3608,
      estimatedOfflineMb: 18,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1921,
        ny1s: 1129,
        offsetM: 1000,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 68.55,
        east: 68.73,
        south: 38.95,
        north: 39.42,
        nx: 217,
        ny: 359,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([67.8, 68.0, 68.2, 68.4]),
        lat: Object.freeze([39.0, 39.2, 39.4]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/366184519",
          badge: Object.freeze({
            ru: "Высшая точка · 5 489 м",
            en: "Highest peak · 5,489 m",
            kk: "Ең биік шың · 5 489 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/2029123576",
          badge: Object.freeze({
            ru: "Вторая вершина · 5 306 м",
            en: "2nd summit · 5,306 m",
            kk: "Екінші шың · 5 306 м",
          }),
        }),
        Object.freeze({
          id: "osm:relation/9489167",
          badge: Object.freeze({
            ru: "Знаменитое озеро",
            en: "Iconic lake",
            kk: "Әйгілі көл",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Фанские горы",
          range: "Гиссаро-Алай · Таджикистан",
          locationLabel: "Фанские горы, Таджикистан / Узбекистан",
          description:
            "Высочайший пик Чимтарга (5 489 м), вершины Большая Ганза, Бодхона, Энергия, Замок и Чапдара, озёра Искандеркуль, Алаудинские, Куликалонские, Мутные, Большое Алло, Маргузорские озёра и альплагерь Артуч.",
        }),
        en: Object.freeze({
          title: "Fann Mountains",
          range: "Hissar-Alay · Tajikistan",
          locationLabel: "Fann Mountains, Tajikistan / Uzbekistan",
          description:
            "Chimtarga Peak (5,489 m), Bolshaya Ganza, Bodkhona, Energiya, Zamok, and Chapdara peaks, Iskanderkul, Alaudin, Kulikalon, Mutnye, Big Allo, Marguzor (Seven) Lakes, and Artuch Base Camp.",
        }),
        kk: Object.freeze({
          title: "Фан таулары",
          range: "Гиссар-Алай · Тәжікстан",
          locationLabel: "Фан таулары, Тәжікстан / Өзбекстан",
          description:
            "Ең биік Чимтарга шыңы (5 489 м), Үлкен Ганза, Бодхона, Энергия, Замок және Чапдара шыңдары, Искандеркөл, Алаудин, Құлиқалон, Мутные, Үлкен Алло, Марғұзор көлдері және Артуч альплагері.",
        }),
      }),
      paths: makePlaceholderPaths("fann-mountains"),
    }),

    "karakoram-k2": Object.freeze({
      id: "karakoram-k2",
      country: Object.freeze(["pk", "cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 76.0,
        east: 76.85,
        south: 35.5,
        north: 36.05,
      }),
      base: 3148,
      maxElevation: 8611,
      areaKm2: 4695,
      estimatedOfflineMb: 14,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2041,
        ny1s: 1321,
        offsetM: 1500,
        scaleM: 0.12,
      }),
      horizonEast: Object.freeze({
        west: 76.85,
        east: 77.03,
        south: 35.5,
        north: 36.05,
        nx: 217,
        ny: 420,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([76.1, 76.3, 76.5, 76.7]),
        lat: Object.freeze([35.6, 35.8, 36.0]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/13681846534",
          badge: Object.freeze({
            ru: "2-я вершина мира · 8 611 м",
            en: "World #2 · 8,611 m",
            kk: "Әлемде 2-ші · 8 611 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/565159951",
          badge: Object.freeze({
            ru: "Восьмитысячник · 8 051 м",
            en: "8,000 m peak · 8,051 m",
            kk: "Сегізмыңдық · 8 051 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/271971145",
          badge: Object.freeze({
            ru: "Восьмитысячник · 8 080 м",
            en: "8,000 m peak · 8,080 m",
            kk: "Сегізмыңдық · 8 080 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Каракорум и К2",
          range: "Балторо · Конкордия · Чогори",
          locationLabel: "Балторо, Пакистан / Китай",
          description:
            "Высочайший узел Каракорума: К2 / Чогори (8 611 м), Броуд-Пик (8 051 м), Гашербрум I и II, Машербрум, башни Транго, ледник Балторо и Конкордия.",
        }),
        en: Object.freeze({
          title: "Karakoram & K2",
          range: "Baltoro · Concordia · Chogori",
          locationLabel: "Baltoro, Pakistan / China",
          description:
            "Heart of the Karakoram: K2 (8,611 m), Broad Peak (8,051 m), Gasherbrum I & II, Masherbrum, Trango Towers, Baltoro Glacier, and Concordia.",
        }),
        kk: Object.freeze({
          title: "Қарақорым және К2",
          range: "Балторо · Конкордия · Чогори",
          locationLabel: "Балторо, Пәкістан / Қытай",
          description:
            "Қарақорымның ең биік торабы: К2 / Чогори (8 611 м), Броуд-Пик (8 051 м), Гашербрум I және II, Машербрум, Транго мұнаралары, Балторо мұздығы және Конкордия.",
        }),
      }),
      paths: makePlaceholderPaths("karakoram-k2"),
    }),

    "elbrus": Object.freeze({
      id: "elbrus",
      country: Object.freeze(["ru", "ge"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 42.15,
        east: 42.9,
        south: 43.08,
        north: 43.52,
      }),
      base: 1042,
      maxElevation: 5642,
      areaKm2: 2973,
      estimatedOfflineMb: 18,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1801,
        ny1s: 1057,
        offsetM: 500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 42.9,
        east: 43.08,
        south: 43.08,
        north: 43.52,
        nx: 217,
        ny: 337,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([42.2, 42.4, 42.6, 42.8]),
        lat: Object.freeze([43.1, 43.3, 43.5]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/281936304",
          badge: Object.freeze({
            ru: "Высшая точка · 5 642 м",
            en: "Highest peak · 5,642 m",
            kk: "Ең биік шың · 5 642 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/281936405",
          badge: Object.freeze({
            ru: "Восточный конус · 5 621 м",
            en: "East summit · 5,621 m",
            kk: "Шығыс шың · 5 621 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3603876755",
          badge: Object.freeze({
            ru: "Легенда Кавказа · 4 710 м",
            en: "Caucasus icon · 4,710 m",
            kk: "Кавказ аңызы · 4 710 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Приэльбрусье и Эльбрус",
          range: "Большой Кавказ · Баксан · Джилы-Су",
          locationLabel: "Кабардино-Балкария, Россия / Грузия",
          description:
            "Высочайшая вершина Европы и Кавказа — Эльбрус (5 642 м), Азау, Терскол, Чегет, Джилы-Су, ущелья Адыл-Су и Адыр-Су, Ушба (4 710 м) и Шхельда.",
        }),
        en: Object.freeze({
          title: "Elbrus & Prielbrusye",
          range: "Greater Caucasus · Baksan · Dzhily-Su",
          locationLabel: "Kabardino-Balkaria, Russia / Georgia",
          description:
            "Highest peak of Europe and the Caucasus — Mount Elbrus (5,642 m), Azau, Terskol, Cheget, Dzhily-Su, Adyl-Su and Adyr-Su gorges, Ushba (4,710 m), and Shkhelda.",
        }),
        kk: Object.freeze({
          title: "Эльбрус және Приэльбрусье",
          range: "Үлкен Кавказ · Бақсан · Жылы-Су",
          locationLabel: "Қабарда-Балқария, Ресей / Грузия",
          description:
            "Еуропа мен Кавказдың ең биік шыңы — Эльбрус (5 642 м), Азау, Терскол, Чегет, Жылы-Су, Адыл-Су және Адыр-Су шатқалдары, Ушба (4 710 м) және Шхельда.",
        }),
      }),
      paths: makePlaceholderPaths("elbrus"),
    }),

    "altai-belukha": Object.freeze({
      id: "altai-belukha",
      country: Object.freeze(["ru", "kz"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 86.1,
        east: 86.95,
        south: 49.5,
        north: 50.18,
      }),
      base: 787,
      maxElevation: 4506,
      areaKm2: 4614,
      estimatedOfflineMb: 22,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2041,
        ny1s: 1633,
        offsetM: 500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 86.95,
        east: 87.13,
        south: 49.5,
        north: 50.18,
        nx: 217,
        ny: 521,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([86.2, 86.4, 86.6, 86.8]),
        lat: Object.freeze([49.6, 49.8, 50.0]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/283190622",
          badge: Object.freeze({
            ru: "Высшая точка · 4 506 м",
            en: "Highest peak · 4,506 m",
            kk: "Ең биік шың · 4 506 м",
          }),
        }),
        Object.freeze({
          id: "osm:way/25958644",
          badge: Object.freeze({
            ru: "Главное озеро",
            en: "Iconic lake",
            kk: "Басты көл",
          }),
        }),
        Object.freeze({
          id: "osm:relation/9902740",
          badge: Object.freeze({
            ru: "Бирюзовая жемчужина",
            en: "Alpine lake",
            kk: "Көгілдір көл",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Алтай и Белуха",
          range: "Катунский хребет · Аккем · Кучерла",
          locationLabel: "Республика Алтай, Россия / Казахстан",
          description:
            "Высшая точка Сибири и Алтая — гора Белуха (4 506 м), Аккемское и Кучерлинское озёра, долина Ярлу, Семь озёр, перевал Кара-Тюрек, Тюнгур, Рахмановские ключи и Коккольский водопад.",
        }),
        en: Object.freeze({
          title: "Altai & Belukha",
          range: "Katun Range · Akkem · Kucherla",
          locationLabel: "Altai Republic, Russia / Kazakhstan",
          description:
            "Highest peak of Siberia and the Altai — Belukha Mountain (4,506 m), Akkem and Kucherla Lakes, Yarlu Valley, Seven Lakes, Kara-Tyurek Pass, Tyungur, Rakhmanov Springs, and Kokkol Waterfall.",
        }),
        kk: Object.freeze({
          title: "Алтай және Мұзтау (Белуха)",
          range: "Қатын жотасы · Ақкем · Көккөл",
          locationLabel: "Алтай, Ресей / Қазақстан",
          description:
            "Сібір мен Алтайдың ең биік шыңы — Мұзтау / Белуха (4 506 м), Ақкем және Кучерла көлдері, Ярлу аңғары, Қара-Түрек асуы, Тюнгур, Рахман қайнары және Көккөл сарқырамасы.",
        }),
      }),
      paths: makePlaceholderPaths("altai-belukha"),
    }),

    "kamchatka-klyuchevskaya": Object.freeze({
      id: "kamchatka-klyuchevskaya",
      country: "ru",
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 160.0,
        east: 160.95,
        south: 55.65,
        north: 56.35,
      }),
      base: 10,
      maxElevation: 4754,
      areaKm2: 4606,
      estimatedOfflineMb: 16,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 2281,
        ny1s: 1681,
        offsetM: 0,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 160.95,
        east: 161.15,
        south: 55.65,
        north: 56.35,
        nx: 241,
        ny: 537,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([160.1, 160.3, 160.5, 160.7, 160.9]),
        lat: Object.freeze([55.7, 55.9, 56.1, 56.3]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/244373306",
          badge: Object.freeze({
            ru: "Высшая точка · 4 754 м",
            en: "Highest volcano · 4,754 m",
            kk: "Ең биік жанартау · 4 754 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1238728773",
          badge: Object.freeze({
            ru: "Вулкан Камень · 4 585 м",
            en: "Kamen · 4,585 m",
            kk: "Камень · 4 585 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/4923709875",
          badge: Object.freeze({
            ru: "Кальдера Толбачик",
            en: "Tolbachik Caldera",
            kk: "Толбачик кальдерасы",
          }),
        }),
        Object.freeze({
          id: "osm:node/282049754",
          badge: Object.freeze({
            ru: "Кратер Безымянный",
            en: "Bezymianny Crater",
            kk: "Безымянный кратері",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Камчатка · Ключевская группа",
          range: "Вулканы Камчатки · Толбачик · Камень",
          locationLabel: "Камчатский край, Россия",
          description:
            "Высочайший действующий вулкан Евразии — Ключевская сопка (4 754 м), вулканы Камень, Безымянный, Острый и Плоский Толбачик, Ушковский, Крестовский, Зимина и Удина, лавовые поля, Мёртвый лес и пос. Ключи.",
        }),
        en: Object.freeze({
          title: "Kamchatka · Klyuchevskaya Group",
          range: "Kamchatka Volcanoes · Tolbachik · Kamen",
          locationLabel: "Kamchatka Krai, Russia",
          description:
            "Highest active volcano in Eurasia — Klyuchevskaya Sopka (4,754 m), Kamen, Bezymianny, Ostry and Plosky Tolbachik, Ushkovsky, Krestovsky, Zimina and Udina volcanoes, lava fields, Dead Forest, and Klyuchi.",
        }),
        kk: Object.freeze({
          title: "Камчатка · Ключевская тобы",
          range: "Камчатка жанартаулары · Толбачик · Камень",
          locationLabel: "Камчатка өлкесі, Ресей",
          description:
            "Еуразияның ең биік әрекеттегі жанартауы — Ключевская шоқысы (4 754 м), Камень, Безымянный, Острый және Плоский Толбачик, Ушковский, Крестовский, Зимина мен Удина жанартаулары, лава алқаптары, Өлі орман және Ключи ауылы.",
        }),
      }),
      paths: makePlaceholderPaths("kamchatka-klyuchevskaya"),
    }),

    chimgan: Object.freeze({
      id: "chimgan",
      country: Object.freeze(["uz", "kz", "kg"]),
      status: "ready",
      rgiRegion: "13_central_asia",
      bounds: Object.freeze({
        west: 69.8,
        east: 70.45,
        south: 41.32,
        north: 41.95,
      }),
      base: 685,
      maxElevation: 3876,
      areaKm2: 3793,
      estimatedOfflineMb: 19,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1561,
        ny1s: 1513,
        offsetM: 500,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 70.45,
        east: 70.63,
        south: 41.32,
        north: 41.95,
        nx: 217,
        ny: 481,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([69.9, 70.1, 70.3]),
        lat: Object.freeze([41.4, 41.6, 41.8]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/3328009998",
          badge: Object.freeze({
            ru: "Символ района · 3 309 м",
            en: "Iconic peak · 3,309 m",
            kk: "Басты шың · 3 309 м",
          }),
        }),
        Object.freeze({
          id: "osm:relation/2979229",
          badge: Object.freeze({
            ru: "Чарвакское море",
            en: "Charvak Reservoir",
            kk: "Шарвақ су қоймасы",
          }),
        }),
        Object.freeze({
          id: "osm:way/186635342",
          badge: Object.freeze({
            ru: "Нефритовое озеро",
            en: "Jade Lake",
            kk: "Нефрит көлі",
          }),
        }),
        Object.freeze({
          id: "osm:node/1253707837",
          badge: Object.freeze({
            ru: "Плато Пулатхан",
            en: "Pulatkhan Plateau",
            kk: "Пулатхан үстірті",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Чимган и Чарвак",
          range: "Западный Тянь-Шань · Амирсой · Урунгач",
          locationLabel: "Ташкентская область, Узбекистан / Казахстан / Кыргызстан",
          description:
            "Большой Чимган (3 309 м), курорты Амирсой и Бельдерсай, Чарвакское водохранилище, плато Пулатхан, Кызылнура, Гулькамские теснины и Нефритовые озёра Урунгач.",
        }),
        en: Object.freeze({
          title: "Chimgan & Charvak",
          range: "Western Tian Shan · Amirsoy · Urungach",
          locationLabel: "Tashkent Region, Uzbekistan / Kazakhstan / Kyrgyzstan",
          description:
            "Greater Chimgan (3,309 m), Amirsoy and Beldersay resorts, Charvak Reservoir, Pulatkhan Plateau, Kyzylnura, Gulkam Gorges, and the Urungach Jade Lakes.",
        }),
        kk: Object.freeze({
          title: "Шымған және Шарвақ",
          range: "Батыс Тянь-Шань · Әмірсай · Урунгач",
          locationLabel: "Ташкент облысы, Өзбекстан / Қазақстан / Қырғызстан",
          description:
            "Үлкен Шымған (3 309 м), Әмірсай және Бельдерсай курорттары, Шарвақ су қоймасы, Пулатхан үстірті, Қызылнұра, Гүлқам шатқалдары және Урунгач нефрит көлдері.",
        }),
      }),
      paths: makePlaceholderPaths("chimgan"),
    }),

    "everest-khumbu": Object.freeze({
      id: "everest-khumbu",
      country: Object.freeze(["np", "cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 86.58,
        east: 87.18,
        south: 27.64,
        north: 28.16,
      }),
      base: 1788,
      maxElevation: 8849,
      areaKm2: 3417,
      estimatedOfflineMb: 14,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1441,
        ny1s: 1249,
        offsetM: 500,
        scaleM: 0.14,
      }),
      horizonEast: Object.freeze({
        west: 87.18,
        east: 87.36,
        south: 27.64,
        north: 28.16,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([86.6, 86.8, 87.0]),
        lat: Object.freeze([27.7, 27.9, 28.1]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/164979149",
          badge: Object.freeze({
            ru: "Крыша мира · 8 849 м",
            en: "Roof of the World · 8,849 m",
            kk: "Әлем шатыры · 8 849 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/335376854",
          badge: Object.freeze({
            ru: "Лхоцзе · 8 516 м",
            en: "Lhotse · 8,516 m",
            kk: "Лхоцзе · 8 516 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/565159946",
          badge: Object.freeze({
            ru: "Макалу · 8 485 м",
            en: "Makalu · 8,485 m",
            kk: "Макалу · 8 485 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/288180659",
          badge: Object.freeze({
            ru: "Чо-Ойю · 8 188 м",
            en: "Cho Oyu · 8,188 m",
            kk: "Чо-Ойю · 8 188 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Эверест и Кхумбу",
          range: "Гималаи · 4 восьмитысячника · EBC",
          locationLabel: "Солукхумбу, Непал / Китай",
          description:
            "Джомолунгма / Эверест (8 849 м), Лхоцзе (8 516 м), Макалу (8 485 м), Чо-Ойю (8 188 м), Ама-Даблам, Нупцзе, Пумори, Кала-Паттар, озёра Гокио, Намче-Базар, Лукла и трек к Базовому лагерю Эвереста.",
        }),
        en: Object.freeze({
          title: "Everest & Khumbu",
          range: "Himalayas · 4 Eight-Thousanders · EBC",
          locationLabel: "Solukhumbu, Nepal / China",
          description:
            "Mount Everest (8,849 m), Lhotse (8,516 m), Makalu (8,485 m), Cho Oyu (8,188 m), Ama Dablam, Nuptse, Pumori, Kala Patthar, Gokyo Lakes, Namche Bazaar, Lukla, and the Everest Base Camp trek.",
        }),
        kk: Object.freeze({
          title: "Эверест және Кхумбу",
          range: "Гималай · 4 сегізмыңдық · EBC",
          locationLabel: "Солукхумбу, Непал / Қытай",
          description:
            "Эверест / Джомолунгма (8 849 м), Лхоцзе (8 516 м), Макалу (8 485 м), Чо-Ойю (8 188 м), Ама-Даблам, Нупцзе, Пумори, Кала-Паттар, Гокио көлдері, Намче-Базар, Лукла және Эверест базалық лагеріне трек.",
        }),
      }),
      paths: makePlaceholderPaths("everest-khumbu"),
    }),

    "annapurna-dhaulagiri": Object.freeze({
      id: "annapurna-dhaulagiri",
      country: Object.freeze(["np"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 83.38,
        east: 84.18,
        south: 28.36,
        north: 28.86,
      }),
      base: 850,
      maxElevation: 8167,
      areaKm2: 4345,
      estimatedOfflineMb: 18,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1601,
        ny1s: 1001,
        offsetM: 400,
        scaleM: 0.13,
      }),
      horizonEast: Object.freeze({
        west: 84.18,
        east: 84.36,
        south: 28.36,
        north: 28.86,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([83.5, 83.8, 84.1]),
        lat: Object.freeze([28.45, 28.6, 28.75]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/530579647",
          badge: Object.freeze({
            ru: "Дхаулагири I · 8 167 м",
            en: "Dhaulagiri I · 8,167 m",
            kk: "Дхаулагири I · 8 167 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/289923681",
          badge: Object.freeze({
            ru: "Аннапурна I · 8 091 м",
            en: "Annapurna I · 8,091 m",
            kk: "Аннапурна I · 8 091 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/727108156",
          badge: Object.freeze({
            ru: "Мачапучаре · 6 993 м",
            en: "Machapuchare · 6,993 m",
            kk: "Мачапучаре · 6 993 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1345507422",
          badge: Object.freeze({
            ru: "Торонг-Ла · 5 416 м",
            en: "Thorong La · 5,416 m",
            kk: "Торонг-Ла · 5 416 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Аннапурна и Дхаулагири",
          range: "Гималаи · Кали-Гандаки · Торонг-Ла",
          locationLabel: "Гандаки, Непал",
          description:
            "Дхаулагири I (8 167 м), Аннапурна I (8 091 м), Аннапурна II (7 937 м), Мачапучаре (6 993 м), перевал Торонг-Ла (5 416 м), озеро Тиличо (4 919 м), ABC, Муктинатх, Джомсом, Мананг, Пун-Хилл и Марди-Химал.",
        }),
        en: Object.freeze({
          title: "Annapurna & Dhaulagiri",
          range: "Himalayas · Kali Gandaki · Thorong La",
          locationLabel: "Gandaki, Nepal",
          description:
            "Dhaulagiri I (8,167 m), Annapurna I (8,091 m), Annapurna II (7,937 m), Machapuchare (6,993 m), Thorong La Pass (5,416 m), Tilicho Lake (4,919 m), Annapurna Base Camp, Muktinath, Jomsom, Manang, Poon Hill, and Mardi Himal.",
        }),
        kk: Object.freeze({
          title: "Аннапурна және Дхаулагири",
          range: "Гималай · Кали-Гандаки · Торонг-Ла",
          locationLabel: "Гандаки, Непал",
          description:
            "Дхаулагири I (8 167 м), Аннапурна I (8 091 м), Аннапурна II (7 937 м), Мачапучаре (6 993 м), Торонг-Ла асуы (5 416 м), Тиличо көлі (4 919 м), ABC, Муктинатх, Джомсом, Мананг, Пун-Хилл және Марди-Химал.",
        }),
      }),
      paths: makePlaceholderPaths("annapurna-dhaulagiri"),
    }),

    kangchenjunga: Object.freeze({
      id: "kangchenjunga",
      country: Object.freeze(["np", "in", "cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 87.84,
        east: 88.42,
        south: 27.46,
        north: 27.94,
      }),
      base: 1108,
      maxElevation: 8586,
      areaKm2: 3050,
      estimatedOfflineMb: 13,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1441,
        ny1s: 1201,
        offsetM: 500,
        scaleM: 0.14,
      }),
      horizonEast: Object.freeze({
        west: 88.42,
        east: 88.6,
        south: 27.46,
        north: 27.94,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([87.95, 88.15, 88.35]),
        lat: Object.freeze([27.55, 27.7, 27.85]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/4462458037",
          badge: Object.freeze({
            ru: "Канченджанга · 8 586 м",
            en: "Kangchenjunga · 8,586 m",
            kk: "Канченджанга · 8 586 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3530571951",
          badge: Object.freeze({
            ru: "Жанну · 7 710 м",
            en: "Jannu · 7,710 m",
            kk: "Жанну · 7 710 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/11694774373",
          badge: Object.freeze({
            ru: "Гоэча-Ла · 4 940 м",
            en: "Goecha La · 4,940 m",
            kk: "Гоэча-Ла · 4 940 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1477924972",
          badge: Object.freeze({
            ru: "Синиолчу · 6 888 м",
            en: "Siniolchu · 6,888 m",
            kk: "Синиолчу · 6 888 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Канченджанга",
          range: "Восточные Гималаи · Жанну · Гоэча-Ла",
          locationLabel: "Тапледжунг, Непал / Сикким, Индия / Китай",
          description:
            "Третья по высоте вершина мира — Канченджанга (8 586 м), Ялунг-Канг (8 505 м), Жанну / Кумбхакарна (7 710 м), Кабру, Синиолчу, Пандим, Северный БЛ Пангпема, Южный БЛ Октанг, перевал Гоэча-Ла (4 940 м) и ледник Зему.",
        }),
        en: Object.freeze({
          title: "Kangchenjunga",
          range: "Eastern Himalayas · Jannu · Goecha La",
          locationLabel: "Taplejung, Nepal / Sikkim, India / China",
          description:
            "World's third-highest peak — Kangchenjunga (8,586 m), Yalung Kang (8,505 m), Jannu / Kumbhakarna (7,710 m), Kabru, Siniolchu, Pandim, Pangpema North BC, Oktang South BC, Goecha La Pass (4,940 m), and Zemu Glacier.",
        }),
        kk: Object.freeze({
          title: "Канченджанга",
          range: "Шығыс Гималай · Жанну · Гоэча-Ла",
          locationLabel: "Тапледжунг, Непал / Сикким, Үндістан / Қытай",
          description:
            "Әлемдегі үшінші ең биік шың — Канченджанга (8 586 м), Ялунг-Канг (8 505 м), Жанну / Кумбхакарна (7 710 м), Кабру, Синиолчу, Пандим, Пангпема Солтүстік БЛ, Октанг Оңтүстік БЛ, Гоэча-Ла асуы (4 940 м) және Зему мұздығы.",
        }),
      }),
      paths: makePlaceholderPaths("kangchenjunga"),
    }),

    "nanga-parbat": Object.freeze({
      id: "nanga-parbat",
      country: Object.freeze(["pk"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 74.22,
        east: 74.98,
        south: 35.02,
        north: 35.6,
      }),
      base: 1023,
      maxElevation: 8126,
      areaKm2: 4448,
      estimatedOfflineMb: 15,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1601,
        ny1s: 1201,
        offsetM: 500,
        scaleM: 0.13,
      }),
      horizonEast: Object.freeze({
        west: 74.98,
        east: 75.16,
        south: 35.02,
        north: 35.6,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([74.35, 74.6, 74.85]),
        lat: Object.freeze([35.15, 35.31, 35.47]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/290594790",
          badge: Object.freeze({
            ru: "Нанга-Парбат · 8 126 м",
            en: "Nanga Parbat · 8,126 m",
            kk: "Нанга-Парбат · 8 126 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/5006126725",
          badge: Object.freeze({
            ru: "БЛ Херлигкоффера · Рупал",
            en: "Herrligkoffer BC · Rupal",
            kk: "Херлигкоффер БЛ · Рупал",
          }),
        }),
        Object.freeze({
          id: "osm:way/346592485",
          badge: Object.freeze({
            ru: "Озеро Рама · Астор",
            en: "Rama Lake · Astore",
            kk: "Рама көлі · Астор",
          }),
        }),
        Object.freeze({
          id: "osm:node/2678783915",
          badge: Object.freeze({
            ru: "Перевал Мазено · 5 377 м",
            en: "Mazeno Pass · 5,377 m",
            kk: "Мазено асуы · 5 377 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Нанга-Парбат",
          range: "Западные Гималаи · Фейри-Медоуз · Стена Рупал",
          locationLabel: "Гилгит-Балтистан, Пакистан",
          description:
            "Девятая по высоте вершина мира — Нанга-Парбат (8 126 м), гигантская стена Рупал и БЛ Херлигкоффера, Фейри-Медоуз, Бейал-Кэмп, Северный БЛ Рахиот, Западный БЛ Диамир, перевал Мазено (5 377 м), пик Рахиот (7 070 м), озеро Рама, Астор и Тарашинг.",
        }),
        en: Object.freeze({
          title: "Nanga Parbat",
          range: "Western Himalayas · Fairy Meadows · Rupal Face",
          locationLabel: "Gilgit-Baltistan, Pakistan",
          description:
            "World's ninth-highest peak — Nanga Parbat (8,126 m), the towering Rupal Face and Herrligkoffer BC, Fairy Meadows, Beyal Camp, Raikhot North BC, Diamir West BC, Mazeno Pass (5,377 m), Rakhiot Peak (7,070 m), Rama Lake, Astore, and Tarashing.",
        }),
        kk: Object.freeze({
          title: "Нанга-Парбат",
          range: "Батыс Гималай · Фейри-Медоуз · Рупал қабырғасы",
          locationLabel: "Гилгит-Балтистан, Пәкістан",
          description:
            "Әлемдегі тоғызыншы ең биік шың — Нанга-Парбат (8 126 м), Рупал қабырғасы мен Херлигкоффер БЛ, Фейри-Медоуз, Бейал-Кэмп, Рахиот Солтүстік БЛ, Диамир Батыс БЛ, Мазено асуы (5 377 м), Рахиот шыңы (7 070 м), Рама көлі, Астор және Тарашинг.",
        }),
      }),
      paths: makePlaceholderPaths("nanga-parbat"),
    }),

    manaslu: Object.freeze({
      id: "manaslu",
      country: Object.freeze(["np", "cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 84.22,
        east: 85.04,
        south: 28.28,
        north: 28.8,
      }),
      base: 777,
      maxElevation: 8163,
      areaKm2: 4631,
      estimatedOfflineMb: 17,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1641,
        ny1s: 1041,
        offsetM: 400,
        scaleM: 0.13,
      }),
      horizonEast: Object.freeze({
        west: 85.04,
        east: 85.22,
        south: 28.28,
        north: 28.8,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([84.35, 84.63, 84.9]),
        lat: Object.freeze([28.38, 28.54, 28.7]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/565159949",
          badge: Object.freeze({
            ru: "Манаслу · 8 163 м",
            en: "Manaslu · 8,163 m",
            kk: "Манаслу · 8 163 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1781744530",
          badge: Object.freeze({
            ru: "Хималчули · 7 893 м",
            en: "Himalchuli · 7,893 m",
            kk: "Хималчули · 7 893 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/1046602455",
          badge: Object.freeze({
            ru: "Ларкья-Ла · 5 106 м",
            en: "Larkya La · 5,106 m",
            kk: "Ларкья-Ла · 5 106 м",
          }),
        }),
        Object.freeze({
          id: "osm:way/246684699",
          badge: Object.freeze({
            ru: "Озеро Бирендра · 3 691 м",
            en: "Birendra Lake · 3,691 m",
            kk: "Бирендра көлі · 3 691 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Манаслу",
          range: "Гималаи · Ларкья-Ла · Долина Цум",
          locationLabel: "Горкха / Мананг, Непал / Китай",
          description:
            "Восьмой по высоте пик мира — Манаслу (8 163 м), Хималчули (7 893 м), Нгади-Чули (7 871 м), перевал Ларкья-Ла (5 106 м), базовый лагерь Манаслу, озеро Бирендра, Самагаон, Самдо, Бимтанг, озеро Понкар, ущелье Будхи-Гандаки и священная долина Цум.",
        }),
        en: Object.freeze({
          title: "Manaslu",
          range: "Himalayas · Larkya La · Tsum Valley",
          locationLabel: "Gorkha / Manang, Nepal / China",
          description:
            "World's eighth-highest peak — Manaslu (8,163 m), Himalchuli (7,893 m), Ngadi Chuli (7,871 m), Larkya La Pass (5,106 m), Manaslu Base Camp, Birendra Lake, Samagaon, Samdo, Bimthang, Ponkar Lake, Budhi Gandaki gorge, and sacred Tsum Valley.",
        }),
        kk: Object.freeze({
          title: "Манаслу",
          range: "Гималай · Ларкья-Ла · Цум алқабы",
          locationLabel: "Горкха / Мананг, Непал / Қытай",
          description:
            "Әлемдегі сегізінші ең биік шың — Манаслу (8 163 м), Хималчули (7 893 м), Нгади-Чули (7 871 м), Ларкья-Ла асуы (5 106 м), Манаслу БЛ, Бирендра көлі, Самагаон, Самдо, Бимтанг, Понкар көлі, Будхи-Гандаки шатқалы және Цум алқабы.",
        }),
      }),
      paths: makePlaceholderPaths("manaslu"),
    }),

    "langtang-shishapangma": Object.freeze({
      id: "langtang-shishapangma",
      country: Object.freeze(["np", "cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 85.2,
        east: 86.02,
        south: 28.0,
        north: 28.52,
      }),
      base: 798,
      maxElevation: 8027,
      areaKm2: 4644,
      estimatedOfflineMb: 16,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1641,
        ny1s: 1041,
        offsetM: 400,
        scaleM: 0.13,
      }),
      horizonEast: Object.freeze({
        west: 86.02,
        east: 86.2,
        south: 28.0,
        north: 28.52,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([85.35, 85.61, 85.87]),
        lat: Object.freeze([28.1, 28.26, 28.42]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/288179924",
          badge: Object.freeze({
            ru: "Шишапангма · 8 027 м",
            en: "Shishapangma · 8,027 m",
            kk: "Шишапангма · 8 027 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3426381138",
          badge: Object.freeze({
            ru: "Лангтанг-Лирунг · 7 227 м",
            en: "Langtang Lirung · 7,227 m",
            kk: "Лангтанг-Лирунг · 7 227 м",
          }),
        }),
        Object.freeze({
          id: "osm:way/24719058",
          badge: Object.freeze({
            ru: "Госайкунда · 4 380 м",
            en: "Gosaikunda · 4,380 m",
            kk: "Госайкунда · 4 380 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/632393142",
          badge: Object.freeze({
            ru: "Церко-Ри · 4 984 м",
            en: "Tserko Ri · 4,984 m",
            kk: "Церко-Ри · 4 984 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Лангтанг и Шишапангма",
          range: "Гималаи · Госайкунда · Кьянджин-Гомпа",
          locationLabel: "Расува, Непал / Тибет, Китай",
          description:
            "Последний, 14-й восьмитысячник Земли — Шишапангма (8 027 м), Лангтанг-Лирунг (7 227 м), Лоэнпо-Ганг (6 979 м), Дордже-Лхакпа (6 966 м), Яла-Пик (5 520 м), Церко-Ри (4 984 м), Кьянджин-Гомпа, священные озёра Госайкунда, перевалы Лаурибина-Ла и Ганджа-Ла.",
        }),
        en: Object.freeze({
          title: "Langtang & Shishapangma",
          range: "Himalayas · Gosaikunda · Kyanjin Gompa",
          locationLabel: "Rasuwa, Nepal / Tibet, China",
          description:
            "The 14th and final eight-thousander on Earth — Shishapangma (8,027 m), Langtang Lirung (7,227 m), Loenpo Gang (6,979 m), Dorje Lhakpa (6,966 m), Yala Peak (5,520 m), Tserko Ri (4,984 m), Kyanjin Gompa, sacred Gosaikunda Lakes, Lauribina La, and Ganja La.",
        }),
        kk: Object.freeze({
          title: "Лангтанг және Шишапангма",
          range: "Гималай · Госайкунда · Кьянджин-Гомпа",
          locationLabel: "Расува, Непал / Тибет, Қытай",
          description:
            "Жердегі 14-ші әрі соңғы сегізмыңдық — Шишапангма (8 027 м), Лангтанг-Лирунг (7 227 м), Лоэнпо-Ганг (6 979 м), Дордже-Лхакпа (6 966 м), Яла-Пик (5 520 м), Церко-Ри (4 984 м), Кьянджин-Гомпа, Госайкунда көлдері, Лаурибина-Ла және Ганджа-Ла асулары.",
        }),
      }),
      paths: makePlaceholderPaths("langtang-shishapangma"),
    }),

    "fuji-hakone": Object.freeze({
      id: "fuji-hakone",
      country: Object.freeze(["jp"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 138.44,
        east: 139.2,
        south: 35.1,
        north: 35.66,
      }),
      base: 0,
      maxElevation: 3776,
      areaKm2: 4290,
      estimatedOfflineMb: 45,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1521,
        ny1s: 1121,
        offsetM: -10,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 139.2,
        east: 139.38,
        south: 35.1,
        north: 35.66,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([138.55, 138.82, 139.09]),
        lat: Object.freeze([35.2, 35.38, 35.56]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/714354378",
          badge: Object.freeze({
            ru: "Фудзи · 3 776 м",
            en: "Mount Fuji · 3,776 m",
            kk: "Фудзи · 3 776 м",
          }),
        }),
        Object.freeze({
          id: "osm:relation/2313174",
          badge: Object.freeze({
            ru: "Озеро Кавагутико",
            en: "Lake Kawaguchiko",
            kk: "Кавагутико көлі",
          }),
        }),
        Object.freeze({
          id: "osm:relation/10349338",
          badge: Object.freeze({
            ru: "Озеро Аси · Хаконэ",
            en: "Lake Ashi · Hakone",
            kk: "Аси көлі · Хаконэ",
          }),
        }),
        Object.freeze({
          id: "osm:node/1654433338",
          badge: Object.freeze({
            ru: "Хиругатаке · 1 673 м",
            en: "Mt. Hirugatake · 1,673 m",
            kk: "Хиругатаке · 1 673 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Фудзи и Хаконэ",
          range: "Пять озёр Фудзи · Хаконэ · Тандзава",
          locationLabel: "Яманаси / Сидзуока / Канагава, Япония",
          description:
            "Высочайшая вершина Японии — стратовулкан Фудзи (3 776 м), все пять озёр Фудзи (Кавагутико, Яманакако, Сайко, Сёдзико, Мотосуко), лес Аокигахара, кальдера Хаконэ и озеро Аси, Овакудани, горы Кинтоки, Хоэй и Тандзава (Хиругатаке, 1 673 м).",
        }),
        en: Object.freeze({
          title: "Mount Fuji & Hakone",
          range: "Fuji Five Lakes · Hakone · Tanzawa",
          locationLabel: "Yamanashi / Shizuoka / Kanagawa, Japan",
          description:
            "Japan's highest peak — Mount Fuji (3,776 m), all Fuji Five Lakes (Kawaguchiko, Yamanakako, Saiko, Shojiko, Motosuko), Aokigahara Forest, Hakone Caldera and Lake Ashi, Owakudani, Mt. Kintoki, Mt. Hoei, and the Tanzawa Mountains (Mt. Hirugatake, 1,673 m).",
        }),
        kk: Object.freeze({
          title: "Фудзи және Хаконэ",
          range: "Фудзидің бес көлі · Хаконэ · Тандзава",
          locationLabel: "Яманаси / Сидзуока / Канагава, Жапония",
          description:
            "Жапонияның ең биік шыңы — Фудзи жанартауы (3 776 м), Фудзидің бес көлі (Кавагутико, Яманакако, Сайко, Сёдзико, Мотосуко), Аокигахара орманы, Хаконэ кальдерасы мен Аси көлі, Овакудани, Кинтоки, Хоэй және Тандзава таулары (Хиругатаке, 1 673 м).",
        }),
      }),
      paths: makePlaceholderPaths("fuji-hakone"),
    }),

    damavand: Object.freeze({
      id: "damavand",
      country: Object.freeze(["ir"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 51.4,
        east: 52.32,
        south: 35.72,
        north: 36.22,
      }),
      base: 672,
      maxElevation: 5610,
      areaKm2: 4603,
      estimatedOfflineMb: 23,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1657,
        ny1s: 901,
        offsetM: 0,
        scaleM: 0.1,
      }),
      horizonEast: Object.freeze({
        west: 52.32,
        east: 52.5,
        south: 35.72,
        north: 36.22,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([51.55, 51.86, 52.17]),
        lat: Object.freeze([35.82, 35.97, 36.12]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/25944923",
          badge: Object.freeze({
            ru: "Демавенд · 5 610 м",
            en: "Damavand · 5,610 m",
            kk: "Демавенд · 5 610 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/3337995119",
          badge: Object.freeze({
            ru: "Холено · 4 375 м",
            en: "Kholeno · 4,375 m",
            kk: "Холено · 4 375 м",
          }),
        }),
        Object.freeze({
          id: "osm:node/27557312",
          badge: Object.freeze({
            ru: "Точал · 3 964 м",
            en: "Tochal · 3,964 m",
            kk: "Точал · 3 964 м",
          }),
        }),
        Object.freeze({
          id: "osm:way/205608156",
          badge: Object.freeze({
            ru: "Водохранилище Лар",
            en: "Lar Reservoir",
            kk: "Лар су қоймасы",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Демавенд и Эльбурс",
          range: "Центральный Эльбурс · Точал · Долина Лар",
          locationLabel: "Мазендеран / Тегеран, Иран",
          description:
            "Высочайший вулкан Азии и высшая точка Ирана — Демавенд (5 610 м) с четырьмя классическими маршрутами (Южный через Баргах-е-Севом, Западный через Симург, Северо-восточный и Северный), нацпарк и водохранилище Лар, пики Холено (4 375 м), Азад-Кух (4 355 м), Точал (3 964 м), долины Дизин, Шемшак, Полур и Рине.",
        }),
        en: Object.freeze({
          title: "Mount Damavand & Alborz",
          range: "Central Alborz · Tochal · Lar Valley",
          locationLabel: "Mazandaran / Tehran, Iran",
          description:
            "Asia's highest volcano and Iran's tallest peak — Mount Damavand (5,610 m) with all four classic routes (South via Bargah-e Sevom, West via Simorgh, NE, and North), Lar National Park and Lar Reservoir, Mt. Kholeno (4,375 m), Azad Kuh (4,355 m), Tochal (3,964 m), Dizin, Shemshak, Polour, and Rineh.",
        }),
        kk: Object.freeze({
          title: "Демавенд және Эльбурс",
          range: "Орталық Эльбурс · Точал · Лар алқабы",
          locationLabel: "Мазендеран / Тегеран, Иран",
          description:
            "Азиядағы ең биік жанартау және Иранның ең биік шыңы — Демавенд (5 610 м), төрт классикалық бағыт, Лар ұлттық паркі мен су қоймасы, Холено (4 375 м), Азад-Кух (4 355 м), Точал (3 964 м), Дизин, Шемшак, Полур және Рине.",
        }),
      }),
      paths: makePlaceholderPaths("damavand"),
    }),
    "gongga-shan": Object.freeze({
      id: "gongga-shan",
      country: Object.freeze(["cn"]),
      status: "ready",
      rgiRegion: "none",
      bounds: Object.freeze({
        west: 101.58,
        east: 102.22,
        south: 29.4,
        north: 30.08,
      }),
      base: 949,
      maxElevation: 7556,
      areaKm2: 4672,
      estimatedOfflineMb: 17,
      dem: Object.freeze({
        nx21: 1281,
        ny21: 1025,
        nx1s: 1537,
        ny1s: 1633,
        offsetM: 500,
        scaleM: 0.12,
      }),
      horizonEast: Object.freeze({
        west: 102.22,
        east: 102.4,
        south: 29.4,
        north: 30.08,
        nx: 217,
        ny: 397,
      }),
      weatherGrid: Object.freeze({
        cols: 9,
        rows: 7,
      }),
      coordTicks: Object.freeze({
        lon: Object.freeze([101.72, 101.9, 102.08]),
        lat: Object.freeze([29.55, 29.74, 29.93]),
      }),
      featured: Object.freeze([
        Object.freeze({
          id: "osm:node/710005654",
          badge: Object.freeze({
            ru: "Гунгашань · 7 556 м",
            en: "Mount Gongga · 7,556 m",
            kk: "Гунгашань · 7 556 м",
          }),
        }),
        Object.freeze({
          id: "osm:way/825252214",
          badge: Object.freeze({
            ru: "Ледник Хайлоугоу",
            en: "Hailuogou Glacier",
            kk: "Хайлоугоу мұздығы",
          }),
        }),
        Object.freeze({
          id: "osm:way/531486942",
          badge: Object.freeze({
            ru: "Озеро Лэнга Цо",
            en: "Lengga Cuo",
            kk: "Лэнга Цо көлі",
          }),
        }),
        Object.freeze({
          id: "osm:node/5083117687",
          badge: Object.freeze({
            ru: "Пик Эдгар · 6 618 м",
            en: "Mt. Edgar · 6,618 m",
            kk: "Эдгар шыңы · 6 618 м",
          }),
        }),
      ]),
      satelliteTiles: makeTileConfig(),
      meta: Object.freeze({
        ru: Object.freeze({
          title: "Гунгашань (Минья Конка)",
          range: "Хэндуаньшань · Хайлоугоу · Кандин",
          locationLabel: "Сычуань, Китай",
          description:
            "Высочайшая вершина провинции Сычуань и хребта Хэндуаньшань — Гунгашань / Минья Конка (7 556 м), ледник Хайлоугоу и Моси, долина Яньцзыгоу, ущелье реки Дадухэ, пики Чжуншань (6 886 м), Эдгар (6 618 м), Цзяцзы (6 540 м), Гросвенор (6 376 м), Реддомейн (6 112 м), Кандин, перевал Чжэдо (4 298 м), перевал Цзымэй, озеро Лэнга Цо и монастырь Гунга.",
        }),
        en: Object.freeze({
          title: "Gongga Shan (Minya Konka)",
          range: "Hengduan · Hailuogou · Kangding",
          locationLabel: "Sichuan, China",
          description:
            "Highest peak of Sichuan and the Hengduan Mountains — Mount Gongga / Minya Konka (7,556 m), Hailuogou Glacier and Moxi, Yanzigou Valley, Dadu River Gorge, Zhongshan Peak (6,886 m), Mt. Edgar (6,618 m), Jiazi Peak (6,540 m), Mt. Grosvenor (6,376 m), Reddomaine (6,112 m), Kangding, Zheduo Pass (4,298 m), Zimei Pass, Lengga Cuo, and Gongga Monastery.",
        }),
        kk: Object.freeze({
          title: "Гунгашань (Минья Конка)",
          range: "Хэндуаньшань · Хайлоугоу · Кандин",
          locationLabel: "Сычуань, Қытай",
          description:
            "Сычуань провинциясы мен Хэндуаньшань жотасының ең биік шыңы — Гунгашань / Минья Конка (7 556 м), Хайлоугоу мұздығы мен Моси, Яньцзыгоу аңғары, Дадухэ шатқалы, Чжуншань (6 886 м), Эдгар (6 618 м), Цзяцзы (6 540 м), Гросвенор (6 376 м), Реддомейн (6 112 м), Кандин, Чжэдо асуы (4 298 м), Цзымэй асуы, Лэнга Цо көлі және Гунга монастыры.",
        }),
      }),
      paths: makePlaceholderPaths("gongga-shan"),
    }),
  });

  function isValidRegionId(id) {
    return typeof id === "string" && REGION_ID_RE.test(id) && Object.prototype.hasOwnProperty.call(REGIONS, id);
  }

  function isRegionReady(regionOrId) {
    const r = typeof regionOrId === "string" ? REGIONS[regionOrId] : regionOrId;
    return Boolean(r && r.status === "ready");
  }

  function readRegionFromUrl() {
    try {
      if (typeof root.location === "undefined" || !root.location.search) return null;
      const params = new URLSearchParams(root.location.search);
      const val = params.get("region");
      return val ? val.trim() : null;
    } catch {
      return null;
    }
  }

  function readRegionFromStorage() {
    try {
      if (typeof root.localStorage === "undefined") return null;
      const val = root.localStorage.getItem(REGION_STORAGE_KEY);
      return val ? val.trim() : null;
    } catch {
      return null;
    }
  }

  function resolveInitialRegionId() {
    const fromUrl = readRegionFromUrl();
    if (isValidRegionId(fromUrl) && isRegionReady(fromUrl)) return fromUrl;
    const fromStore = readRegionFromStorage();
    if (isValidRegionId(fromStore) && isRegionReady(fromStore)) return fromStore;
    return DEFAULT_REGION_ID;
  }

  function saveActiveRegionId(id, opts) {
    const targetId = isValidRegionId(id) && isRegionReady(id) ? id : DEFAULT_REGION_ID;
    try {
      if (typeof root.localStorage !== "undefined") {
        root.localStorage.setItem(REGION_STORAGE_KEY, targetId);
      }
    } catch {}
    if ((!opts || opts.updateUrl !== false) && typeof root.history !== "undefined" && typeof root.location !== "undefined") {
      try {
        const url = new URL(root.location.href);
        if (targetId === DEFAULT_REGION_ID) {
          url.searchParams.delete("region");
        } else {
          url.searchParams.set("region", targetId);
        }
        root.history.replaceState(null, "", url.pathname + url.search + url.hash);
      } catch {}
    }
    return targetId;
  }

  let activeRegionId = resolveInitialRegionId();

  function getRegion(id) {
    return (isValidRegionId(id) && REGIONS[id]) || REGIONS[DEFAULT_REGION_ID];
  }

  function getActiveRegion() {
    return REGIONS[activeRegionId] || REGIONS[DEFAULT_REGION_ID];
  }

  function setActiveRegion(id, opts) {
    if (!isValidRegionId(id)) {
      throw new Error("Unknown region id: " + String(id));
    }
    if ((!opts || opts.requireReady !== false) && !isRegionReady(id)) {
      throw new Error("Region is not ready: " + String(id));
    }
    activeRegionId = id;
    if (opts && opts.persist) {
      saveActiveRegionId(id, opts);
    }
    return REGIONS[activeRegionId];
  }

  function listRegions() {
    return Object.keys(REGIONS);
  }

  function listRegionObjects() {
    return Object.values(REGIONS);
  }

  function getRegionCountries(regionOrId) {
    const region = typeof regionOrId === "string" ? getRegion(regionOrId) : regionOrId;
    const raw = region && region.country;
    const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
    const out = [];
    for (const item of arr) {
      const code = String(item || "").trim().toLowerCase();
      if (code && !out.includes(code)) out.push(code);
    }
    return out;
  }

  function listCountries() {
    const seen = [];
    for (const reg of listRegionObjects()) {
      for (const code of getRegionCountries(reg)) {
        if (!seen.includes(code)) seen.push(code);
      }
    }
    return seen;
  }

  function getCountryMeta(code, lang) {
    const c = String(code || "").trim().toLowerCase();
    const l = lang === "en" || lang === "kk" ? lang : "ru";
    const entry = Object.prototype.hasOwnProperty.call(COUNTRIES, c) ? COUNTRIES[c] : null;
    if (entry) {
      return { code: c, flag: entry.flag || countryCodeToFlag(c), label: entry[l] || entry.ru || entry.en || c.toUpperCase() };
    }
    let label = "";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
        label = new Intl.DisplayNames([l], { type: "region" }).of(c.toUpperCase()) || "";
      }
    } catch {}
    return { code: c, flag: countryCodeToFlag(c), label: label || c.toUpperCase() };
  }

  function getRegionMeta(regionOrId, lang) {
    const region = typeof regionOrId === "string" ? getRegion(regionOrId) : (regionOrId || getActiveRegion());
    const meta = region && region.meta ? region.meta : {};
    const l = lang === "en" || lang === "kk" ? lang : "ru";
    return meta[l] || meta.ru || meta.en || { title: region?.id || "", range: "", locationLabel: "", description: "" };
  }

  const api = Object.freeze({
    DEFAULT_REGION_ID,
    REGION_STORAGE_KEY,
    COUNTRIES,
    REGIONS,
    getRegion,
    getActiveRegion,
    setActiveRegion,
    isRegionReady,
    resolveInitialRegionId,
    saveActiveRegionId,
    getRegionMeta,
    getRegionCountries,
    getCountryMeta,
    listCountries,
    listRegions,
    listRegionObjects,
  });

  root.__alatauRegionRegistry = api;
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);

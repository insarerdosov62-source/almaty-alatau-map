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
      minZoom: 13,
      maxZoom: 17,
      maxTiles: 192,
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
      country: "kz",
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
          locationLabel: "Алматы, Казахстан",
          description:
            "Центральный хребет, пик Талгар, Медеу, Шымбулак, Большое Алматинское озеро и Каскелен.",
        }),
        en: Object.freeze({
          title: "Almaty Mountains",
          range: "Zailiysky Alatau",
          locationLabel: "Almaty, Kazakhstan",
          description:
            "Central ridge, Talgar Peak, Medeu, Shymbulak, Big Almaty Lake, and Kaskelen.",
        }),
        kk: Object.freeze({
          title: "Алматы таулары",
          range: "Іле Алатауы",
          locationLabel: "Алматы, Қазақстан",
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
      country: "kz",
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
          locationLabel: "Саты, Казахстан",
          description:
            "Каскад Кольсайских озёр, затопленный лес Каинды и тропы хребта Кунгей Алатау.",
        }),
        en: Object.freeze({
          title: "Kolsay & Kaindy",
          range: "Kungey Alatau",
          locationLabel: "Saty, Kazakhstan",
          description:
            "Cascade of Kolsay Lakes, the sunken forest of Kaindy, and Kungey Alatau trails.",
        }),
        kk: Object.freeze({
          title: "Көлсай және Қайыңды",
          range: "Күнгей Алатау",
          locationLabel: "Саты, Қазақстан",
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
      country: "kz",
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
          locationLabel: "Текели, Казахстан",
          description:
            "Ущелье Кора, водопад Бурхан-Булак и высочайшая точка хребта — пик Бесбакан / Семёнова-Тянь-Шанского (4 622 м).",
        }),
        en: Object.freeze({
          title: "Jungar Alatau",
          range: "Besbakan · Burkhan-Bulak · Kora",
          locationLabel: "Tekeli, Kazakhstan",
          description:
            "Kora Gorge, Burkhan-Bulak waterfall, and the highest summit — Besbakan / Semyonov-Tyan-Shanskiy Peak (4,622 m).",
        }),
        kk: Object.freeze({
          title: "Жетісу Алатауы",
          range: "Бесбақан · Бұрханбұлақ · Қора",
          locationLabel: "Текелі, Қазақстан",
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
      country: "tj",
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
          locationLabel: "Фанские горы, Таджикистан",
          description:
            "Высочайший пик Чимтарга (5 489 м), вершины Большая Ганза, Бодхона, Энергия, Замок и Чапдара, озёра Искандеркуль, Алаудинские, Куликалонские, Мутные, Большое Алло, Маргузорские озёра и альплагерь Артуч.",
        }),
        en: Object.freeze({
          title: "Fann Mountains",
          range: "Hissar-Alay · Tajikistan",
          locationLabel: "Fann Mountains, Tajikistan",
          description:
            "Chimtarga Peak (5,489 m), Bolshaya Ganza, Bodkhona, Energiya, Zamok, and Chapdara peaks, Iskanderkul, Alaudin, Kulikalon, Mutnye, Big Allo, Marguzor (Seven) Lakes, and Artuch Base Camp.",
        }),
        kk: Object.freeze({
          title: "Фан таулары",
          range: "Гиссар-Алай · Тәжікстан",
          locationLabel: "Фан таулары, Тәжікстан",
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

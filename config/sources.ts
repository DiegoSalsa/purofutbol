// Pirlo original: https://pirllotv.hair/wp-content/uploads/futbol-agenda/agenda.json
// Pirlo alternativo: https://pirlotvonoine.site/api/agenda (contrato events).
// Angulo HTML: https://alangulotv.cx/agenda.php (carga la misma agenda JS).
// Respaldos pendientes: alangulotv.st y alangulotv.net.
// Adstrim respaldo: https://adstrim.site/api/matches (sin DNS el 2026-11-29).
// El build nativo lee endpoints y nativeMedia como objetos compatibles con JSON.
export const endpoints = {
  "agenda18": ["https://api.wqxag.com/diaries.json", "https://agenda18.com/agenda.json"],
  "pirlo": ["https://pirlootv.rest/wp-content/uploads/futbol-agenda/agenda.json"],
  "angulotv": {"scripts": ["https://alangulotv.cx/eventos.js"]},
  "adstrim": ["https://adstrim.quest/api/matches"]
} as const

export const nativeMedia = {
  "catalogs": [],
  "approved": [{"origin": "https://test-streams.mux.dev", "pathPrefix": "/x36xhzz/"}],
  "demo": "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
} as const

// Programación de las semifinales contrastada con ADN Radio y Radio Riquelme.
// Programación de la fecha 30 contrastada con BioBioChile (2026-12-01).
export const nativeClub = {
  "teamId": "4139",
  "fixtures": "https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/4139/schedule?fixture=true",
  "crest": "https://a.espncdn.com/i/teamlogos/soccer/500/4139.png",
  "coverage": [
    {
      "eventId": "401936514",
      "day": "2026-12-03",
      "video": "TV: TNT Sports Premium · Streaming: HBO Max",
      "radio": [
        {"name": "ADN Deportes", "url": "https://www.adnradio.cl/?autoplay=true"},
        {"name": "Radio Riquelme", "url": "https://radioriquelme.cl/podcast/en-vivo/"}
      ]
    },
    {
      "eventId": "401850714",
      "day": "2026-12-06",
      "video": "Streaming: HBO Max"
    },
    {
      "eventId": "401936513",
      "day": "2026-12-10",
      "video": "TV: TNT Sports Premium · Streaming: HBO Max"
    }
  ]
} as const

export const guide = {
  timeZone: 'America/Santiago',
  routes: { agenda: '/api/agenda', manifest: '/guide.webmanifest', worker: '/guide-sw.js' },
  embed: { path: '/embed/eventos.html', param: 'r' },
  ttl: { today: 45_000, future: 1_800_000, maxTodayAge: 180_000, signal: 180_000 },
  timeout: { source: 8_000, signal: 8_000, stall: 12_000 },
  verificationConcurrency: 3,
  redirectLimit: 1,
} as const

export const desktopSources = {
  calendar: 'https://www.campeonatochileno.cl/pagina-2026/',
  broadcast: 'https://tntsports.cl/nacional/la-u-visita-a-ohiggins-cuando-a-que-hora-y-donde-ver-en-vivo-20261118-0032.html',
  currentMatch: {
    tnt: 'https://tntsports.cl/amp/nacional/Concepcion-vs-La-U-Cuando-juegan-hora-donde-ver-en-vivo-fecha-29-Liga-de-Primera-Mercado-Libre-2026-20261127-0021.html',
    adn: 'https://prisachile-adn-radio-prod.web.arc-cdn.net/2026/11/29/partidos-del-futbol-chileno-hoy-29-de-noviembre-que-duelos-se-juegan-y-donde-ver-en-vivo-por-TV-y-online/',
    anfp: 'https://www.campeonatochileno.cl/match/deportes-concepcion-universidad-de-chile-2026-11-29/',
  },
  iptv: {
    repositoryPage: 'https://github.com/iptv-org/iptv/blob/master/streams/cl.m3u',
    playlist: 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/cl.m3u',
  },
  demo: {
    video: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    videoDocs: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video',
    hls: nativeMedia.demo,
    hlsDocs: 'https://github.com/video-dev/hls.js',
  },
  official: {
    hbo: 'https://www.hbomax.com/cl/es/tnt-sports',
    tnt: 'https://tntsports.cl/site/programacion-tntsports-premium/',
  },
  rdapRegistry: 'https://data.iana.org/rdap/dns.json',
  asnRegistry: 'origin.asn.cymru.com',
  asnNames: 'asn.cymru.com',
  knownSource: 'https://la18hd.su/',
} as const

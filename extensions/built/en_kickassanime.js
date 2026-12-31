/// <reference path="../../hoshi.d.ts" />

// KickAssAnime (https://kaa.al): a clean JSON API for browsing, search,
// details and episodes. Streams come from the site's own "cat-player": the
// player page embeds an HLS master playlist, which is served only when a
// Referer header from the player is sent. Converted from Yuzono's
// KickAssAnime.kt, but reading the player's Astro props instead of running its
// obfuscated decryption script.

var BASE = 'https://kaa.al';
var API = BASE + '/api/show';
var FSEARCH = BASE + '/api/fsearch';
var IMG = BASE + '/image/poster';

function posterUrl(p) {
  if (!p || !p.hq) return undefined;
  return IMG + '/' + p.hq + '.webp';
}

function toEntry(a) {
  if (!a || !a.slug) return null;
  var title = a.title_en && a.title_en.length ? a.title_en : a.title;
  title = (title || a.slug).trim();
  var e = {
    id: a.slug,
    type: 'anime',
    title: title,
  };
  var cover = posterUrl(a.poster);
  if (cover) e.cover = cover;
  return e;
}

function parseStatus(s) {
  if (s === 'finished_airing') return 'completed';
  if (s === 'currently_airing') return 'ongoing';
  return 'unknown';
}

// Pull the HLS manifest out of the cat-player page's Astro props. The player
// writes props as HTML-escaped JSON on its custom element.
function manifestFromPlayer(html) {
  var m = /manifest&quot;:\[0,&quot;(https:\/\/[^&]+)&quot;\]/.exec(html);
  if (!m) {
    m = /manifest":\[0,"(https:\/\/[^"]+)"/.exec(html);
  }
  return m ? m[1] : null;
}

// The same props carry subtitle tracks as [code, {language, name, src}] tuples.
function subtitlesFromPlayer(html, referer) {
  var re = /language&quot;:\[0,&quot;([^&]+)&quot;\],&quot;name&quot;:\[0,&quot;([^&]+)&quot;\],&quot;src&quot;:\[0,&quot;(https:[^&]+)&quot;\]/g;
  var out = [];
  var m;
  while ((m = re.exec(html)) !== null) {
    out.push({
      url: m[3].replace(/^https:\/+/i, 'https://'),
      label: m[2],
      language: m[1],
      headers: { Referer: referer, Origin: BASE },
    });
  }
  return out;
}

// id is "{slug}/ep-{num}-{slug}"; the API wants "episode/ep-{num}-{slug}".
async function serversFor(id) {
  var parts = String(id).split('/');
  var slug = parts[0];
  var epPart = parts.slice(1).join('/');
  var resp = await http.get(API + '/' + slug + '/episode/' + epPart);
  var data = resp.json();
  var servers = [];
  var list = data.servers || [];
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (!s.src) continue;
    var srv = { id: s.src, name: s.name || s.shortName || ('Server ' + (i + 1)) };
    if (data.language) srv.audio = data.language.indexOf('en') === 0 ? 'dub' : 'sub';
    servers.push(srv);
  }
  return servers;
}

// ---------------------------------------------------------------------------
// Filters — Filters.kt
// ---------------------------------------------------------------------------

// The site takes its filters as one base64-encoded JSON object, so the values
// here are exactly the names it files each anime under.
const GENRES = [
  'Action', 'Adult Cast', 'Adventure', 'Anthropomorphic',
  'Avant Garde', 'Award Winning', 'Boys Love', 'CGDCT',
  'Childcare', 'Combat Sports', 'Comedy', 'Crossdressing',
  'Delinquents', 'Detective', 'Drama', 'Ecchi',
  'Educational', 'Erotica', 'Fantasy', 'Gag Humor',
  'Girls Love', 'Gore', 'Gourmet', 'Harem',
  'High Stakes Game', 'Historical', 'Horror', 'Idols (Female)',
  'Idols (Male)', 'Isekai', 'Iyashikei', 'Josei',
  'Kids', 'Love Polygon', 'Magical Sex Shift', 'Mahou Shoujo',
  'Martial Arts', 'Mecha', 'Medical', 'Military',
  'Music', 'Mystery', 'Mythology', 'Organized Crime',
  'Otaku Culture', 'Parody', 'Performing Arts', 'Pets',
  'Psychological', 'Racing', 'Reincarnation', 'Reverse Harem',
  'Romance', 'Romantic Subtext', 'Samurai', 'School',
  'Sci-Fi', 'Seinen', 'Shoujo', 'Shounen',
  'Showbiz', 'Slice of Life', 'Space', 'Sports',
  'Strategy Game', 'Super Power', 'Supernatural', 'Survival',
  'Suspense', 'Team Sports', 'Time Travel', 'Urban Fantasy',
  'Vampire', 'Video Game', 'Villainess', 'Visual Arts',
  'Workplace',
];

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'finished', label: 'Finished Airing' },
  { value: 'airing', label: 'Currently Airing' },
];

const TYPES = [
  { value: '', label: 'All' },
  { value: 'tv', label: 'TV' },
  { value: 'movie', label: 'Movie' },
  { value: 'ona', label: 'ONA' },
  { value: 'ova', label: 'OVA' },
  { value: 'special', label: 'SPECIAL' },
  { value: 'tv_special', label: 'TV_SPECIAL' },
];

// Kotlin builds the year list from the current year back to 1967.
function yearOptions() {
  const years = [{ value: '', label: 'All' }];
  const now = new Date().getFullYear();
  for (let year = now; year >= 1967; year--) {
    years.push({ value: String(year), label: String(year) });
  }
  return years;
}

// Standard base64, written out because the sandbox has no btoa().
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(text) {
  // The JSON is sent as UTF-8 bytes, so any non-ASCII character is widened first.
  const bytes = [];
  for (const char of unescapeUtf8(text)) bytes.push(char.charCodeAt(0) & 0xff);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | ((b1 === undefined ? 0 : b1) >> 4)];
    out += b1 === undefined ? '=' : B64_ALPHABET[((b1 & 15) << 2) | ((b2 === undefined ? 0 : b2) >> 6)];
    out += b2 === undefined ? '=' : B64_ALPHABET[b2 & 63];
  }
  return out;
}

/** The UTF-8 bytes of a string, one per character. */
function unescapeUtf8(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      out += text[i];
    } else if (code < 0x800) {
      out += String.fromCharCode(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      out += String.fromCharCode(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return out;
}

/** Kotlin's getSearchParameters(): the chosen filters as base64 JSON, or null. */
function encodeFilters(chosen) {
  const payload = {};
  const genres = chosen.genre || [];
  if (genres.length) payload.genres = genres;
  const year = (chosen.year || [])[0];
  if (year) payload.year = Number(year);
  const status = (chosen.status || [])[0];
  if (status) payload.status = status;
  const type = (chosen.type || [])[0];
  if (type) payload.type = type;
  const json = JSON.stringify(payload);
  return json === '{}' ? null : base64(json);
}

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'popular') {
      var resp = await http.get(API + '/trending', { query: { page: String(page) } });
      var data = resp.json();
      var result = data.result || [];
      var hasNext = (data.page_count || 0) > page;
      return { entries: result.map(toEntry).filter(Boolean), hasNextPage: hasNext };
    }
    var latest = await http.get(API + '/recent', { query: { type: 'all', page: String(page) } });
    var ld = latest.json();
    return {
      entries: (ld.result || []).map(toEntry).filter(Boolean),
      hasNextPage: !!ld.hadNext,
    };
  },

  filters: function () {
    return [
      { key: 'genre', title: 'Genre', kind: 'many', options: GENRES },
      { key: 'year', title: 'Year', kind: 'one', options: yearOptions() },
      { key: 'status', title: 'Status', kind: 'one', options: STATUSES },
      { key: 'type', title: 'Type', kind: 'one', options: TYPES },
    ];
  },

  search: async function ({ query, page, filters }) {
    var q = (query || '').trim();
    var encoded = encodeFilters(filters || {});

    if (!q) {
      // KickAssAnime.kt getAnimeList(): this one lives at /api/anime, not under
      // /api/show, which answers 404.
      var listQuery = { page: String(page) };
      if (encoded) listQuery.filters = encoded;
      var pop = await http.get(BASE + '/api/anime', { query: listQuery });
      var pd = pop.json();
      return {
        entries: (pd.result || []).map(toEntry).filter(Boolean),
        hasNextPage: (pd.maxPage || page) > page,
      };
    }
    var resp = await http.post(FSEARCH, {
      json: { page: page, query: q, filters: encoded },
      headers: { 'Content-Type': 'application/json' },
    });
    var data = resp.json();
    return {
      entries: (data.result || []).map(toEntry).filter(Boolean),
      hasNextPage: (data.maxPage || page) > page,
    };
  },

  details: async function ({ id }) {
    var resp = await http.get(API + '/' + id);
    var a = resp.json();

    var descParts = [];
    if (a.synopsis) descParts.push(a.synopsis);
    if (a.title_original) descParts.push('Original title: ' + a.title_original);
    if (a.type) descParts.push('Type: ' + String(a.type).toUpperCase());
    if (a.year) descParts.push('Year: ' + a.year);

    // Resolve episodes: the slug differs per language, so use the first
    // language that returns any, then walk its pages.
    var langsResp = await http.get(API + '/' + id + '/language', { allowErrors: true });
    var langs = (langsResp.ok ? langsResp.json().result : null) || ['en-US', 'ja-JP'];

    var units = [];
    for (var i = 0; i < langs.length && !units.length; i++) {
      var lang = langs[i];
      var first = await http.get(API + '/' + id + '/episodes', {
        query: { page: '1', lang: lang },
        allowErrors: true,
      });
      if (!first.ok) continue;
      var fd = first.json();
      var eps = (fd.result || []).slice();
      var pages = (fd.pages || []).length;
      for (var p = 2; p <= pages; p++) {
        var more = await http.get(API + '/' + id + '/episodes', {
          query: { page: String(p), lang: lang },
          allowErrors: true,
        });
        if (more.ok) eps = eps.concat(more.json().result || []);
      }
      for (var j = 0; j < eps.length; j++) {
        var ep = eps[j];
        var num = parseFloat(ep.episode_string != null ? ep.episode_string : ep.episode_number);
        var label = 'Episode ' + (ep.episode_string != null ? ep.episode_string : ep.episode_number);
        if (ep.title) label += ' - ' + ep.title;
        var u = {
          id: id + '/ep-' + (ep.episode_string != null ? ep.episode_string : ep.episode_number) + '-' + ep.slug,
          title: label,
        };
        if (!isNaN(num)) u.number = num;
        units.push(u);
      }
    }

    return {
      id: id,
      type: 'anime',
      title: (a.title_en && a.title_en.length ? a.title_en : a.title) || id,
      cover: posterUrl(a.poster),
      description: descParts.length ? descParts.join('\n\n') : undefined,
      genres: (a.genres || []).length ? a.genres : undefined,
      status: parseStatus(a.status),
      webUrl: BASE + '/anime/' + id,
      units: units,
    };
  },

  servers: async function ({ id }) {
    return await serversFor(id);
  },

  streams: async function ({ id, server }) {
    var url = server;
    if (!url) {
      var list = await serversFor(id);
      if (!list.length) throw new Error('No servers found for this episode.');
      url = list[0].id;
    }
    var resp = await http.get(url);
    var manifest = manifestFromPlayer(resp.text);
    if (!manifest) throw new Error('Could not find a stream for this episode.');
    // The DASH hosts sometimes emit a malformed "https:////host/path".
    manifest = manifest.replace(/^https:\/+/i, 'https://');
    var isDash = /\.mpd(\?|#|$)/i.test(manifest);
    var stream = {
      url: manifest,
      label: isDash ? 'DASH' : 'HLS',
      headers: { Referer: url, Origin: BASE },
    };
    var subs = subtitlesFromPlayer(resp.text, url);
    if (subs.length) stream.subtitles = subs;
    return [stream];
  },

  locate: function ({ url }) {
    if (url.indexOf('kaa.al') < 0 && url.indexOf('kaa.lt') < 0 && url.indexOf('kaa.to') < 0) {
      return null;
    }
    var m = /\/anime\/([^/?#]+)/.exec(url);
    if (m) return { id: m[1], type: 'anime' };
    return null;
  },
});

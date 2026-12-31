/// <reference path="../../hoshi.d.ts" />

// AnimeSuge (https://animesuge.cz): an "Anikoto"-theme anime site. Browsing,
// search, details, episodes and servers all come from clean HTML/JSON ajax
// endpoints. Streams are played through the site's MegaPlay player, whose
// sources endpoint returns an AES-encrypted file list: this script decrypts it
// with a small pure-JS AES-256-CBC (Hoshi has no window or WebCrypto).
// Converted from Yuzono's AnimeSuge.kt / AnikotoTheme.kt.

var BASE = 'https://animesuge.cz';
var MEGA = 'https://megaplay.buzz';
var AJAX_HEADERS = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function strToBytes(s) {
  var a = [];
  for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i) & 0xff);
  return a;
}

function b64ToBytes(str) {
  var B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  var out = [];
  var bits = 0, val = 0;
  for (var i = 0; i < s.length; i++) {
    val = (val << 6) | B.indexOf(s.charAt(i));
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >> bits) & 0xff);
    }
  }
  return out;
}

function bytesToString(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

// ---------------------------------------------------------------------------
// AES-256-CBC decrypt (AES from scratch, for MegaPlay's encrypted file list)
// ---------------------------------------------------------------------------

var SBOX = new Array(256);
var INV_SBOX = new Array(256);
(function () {
  function rotl8(x, n) { return ((x << n) | (x >> (8 - n))) & 0xff; }
  var p = 1, q = 1;
  do {
    p = (p ^ (p << 1) ^ ((p & 0x80) ? 0x1b : 0)) & 0xff;
    q ^= (q << 1) & 0xff;
    q ^= (q << 2) & 0xff;
    q ^= (q << 4) & 0xff;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    q &= 0xff;
    SBOX[p] = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63) & 0xff;
  } while (p !== 1);
  SBOX[0] = 0x63;
  for (var i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i;
})();

var RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36, 0x6c, 0xd8, 0xab, 0x4d, 0x9a];

function xtime(a) { a <<= 1; return (a & 0x100) ? (a ^ 0x1b) & 0xff : a & 0xff; }
function gmul(a, b) {
  var r = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) r ^= a;
    b >>= 1;
    a = xtime(a);
  }
  return r & 0xff;
}

function expandKey256(key) {
  var Nk = 8, Nr = 14;
  var w = [];
  for (var i = 0; i < Nk; i++) w.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
  for (var i2 = Nk; i2 < 4 * (Nr + 1); i2++) {
    var t = w[i2 - 1].slice();
    if (i2 % Nk === 0) {
      t = [t[1], t[2], t[3], t[0]];
      t = [SBOX[t[0]], SBOX[t[1]], SBOX[t[2]], SBOX[t[3]]];
      t[0] ^= RCON[i2 / Nk - 1];
    } else if (Nk > 6 && i2 % Nk === 4) {
      t = [SBOX[t[0]], SBOX[t[1]], SBOX[t[2]], SBOX[t[3]]];
    }
    w.push([w[i2 - Nk][0] ^ t[0], w[i2 - Nk][1] ^ t[1], w[i2 - Nk][2] ^ t[2], w[i2 - Nk][3] ^ t[3]]);
  }
  return w;
}

function invMixColumns(s) {
  var a = s.slice();
  s[0] = gmul(a[0], 14) ^ gmul(a[1], 11) ^ gmul(a[2], 13) ^ gmul(a[3], 9);
  s[1] = gmul(a[0], 9) ^ gmul(a[1], 14) ^ gmul(a[2], 11) ^ gmul(a[3], 13);
  s[2] = gmul(a[0], 13) ^ gmul(a[1], 9) ^ gmul(a[2], 14) ^ gmul(a[3], 11);
  s[3] = gmul(a[0], 11) ^ gmul(a[1], 13) ^ gmul(a[2], 9) ^ gmul(a[3], 14);
  return s;
}

function invShiftRows(s) {
  return [s[0], s[13], s[10], s[7], s[4], s[1], s[14], s[11], s[8], s[5], s[2], s[15], s[12], s[9], s[6], s[3]];
}

function decryptBlock(block, w) {
  var Nr = 14;
  var s = block.slice();
  for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) s[4 * c + r] ^= w[4 * Nr + c][r];
  for (var round = Nr - 1; round >= 1; round--) {
    s = invShiftRows(s);
    for (var i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    for (var c2 = 0; c2 < 4; c2++) for (var r2 = 0; r2 < 4; r2++) s[4 * c2 + r2] ^= w[4 * round + c2][r2];
    for (var c3 = 0; c3 < 4; c3++) {
      var col = invMixColumns([s[4 * c3], s[4 * c3 + 1], s[4 * c3 + 2], s[4 * c3 + 3]]);
      s[4 * c3] = col[0]; s[4 * c3 + 1] = col[1]; s[4 * c3 + 2] = col[2]; s[4 * c3 + 3] = col[3];
    }
  }
  s = invShiftRows(s);
  for (var i2 = 0; i2 < 16; i2++) s[i2] = INV_SBOX[s[i2]];
  for (var c4 = 0; c4 < 4; c4++) for (var r4 = 0; r4 < 4; r4++) s[4 * c4 + r4] ^= w[c4][r4];
  return s;
}

function aesCbcDecrypt(data, key, iv) {
  var k = key.slice();
  while (k.length < 32) k.push(0);
  k = k.slice(0, 32);
  var v = iv.slice();
  while (v.length < 16) v.push(0);
  v = v.slice(0, 16);
  var w = expandKey256(k);
  var out = [];
  var prev = v;
  for (var i = 0; i < data.length; i += 16) {
    var chunk = data.slice(i, i + 16);
    var dec = decryptBlock(chunk, w);
    for (var j = 0; j < 16; j++) out.push(dec[j] ^ prev[j]);
    prev = chunk;
  }
  var pad = out[out.length - 1];
  if (pad > 0 && pad <= 16) {
    var ok = true;
    for (var p = out.length - pad; p < out.length; p++) if (out[p] !== pad) { ok = false; break; }
    if (ok) out = out.slice(0, out.length - pad);
  }
  return out;
}

var MEGA_KEY = 'i?LMTAx0Q6,:}50U';
var MEGA_IV = "W0;27ToaUpl_P%'c";

function megaplayFile(enc) {
  var bytes = aesCbcDecrypt(b64ToBytes(enc), strToBytes(MEGA_KEY), strToBytes(MEGA_IV));
  return JSON.parse(bytesToString(bytes)).file;
}

// ---------------------------------------------------------------------------
// Site parsing
// ---------------------------------------------------------------------------

var EP_SUFFIX = /\/ep-\d+$/;

function animePath(href) {
  if (!href) return null;
  var path = href.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  if (!/^\/anime\//.test(path)) return null;
  path = path.replace(EP_SUFFIX, '');
  return path;
}

function cardEntry(card) {
  var link = card.selectOne('a.poster[href]') || card.selectOne('a.name[href]');
  if (!link && card.tag === 'a' && card.attr('href')) link = card;
  if (!link) link = card.selectOne('a[href*="/anime/"]');
  if (!link) return null;
  var id = animePath(link.absUrl('href') || link.attr('href'));
  if (!id) return null;
  var nameEl = card.selectOne('div.name');
  var img = card.selectOne('img');
  var title = (nameEl && nameEl.text) || (img && img.attr('alt')) || link.text || '';
  title = (title || '').trim();
  if (!title) return null;
  var e = { id: id, type: 'anime', title: title };
  var cover = img ? (img.attr('data-src') || img.absUrl('src') || img.attr('src')) : null;
  if (cover) e.cover = cover;
  return e;
}

function listEntries(doc) {
  var cards = doc.select('div.main-card > div.item, div.item, a.item');
  var seen = {};
  var entries = [];
  for (var i = 0; i < cards.length; i++) {
    var e = cardEntry(cards[i]);
    if (e && !seen[e.id]) { seen[e.id] = true; entries.push(e); }
  }
  return entries;
}

function maxPage(doc) {
  var links = doc.select('nav ul.pagination a.page-link[href], ul.pagination a.page-link[href]');
  var max = 1;
  for (var i = 0; i < links.length; i++) {
    var m = /[?&]page=(\d+)/.exec(links[i].attr('href') || '');
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max;
}

function metaText(html, label) {
  var re = new RegExp('>' + label + ':\\s*</div>\\s*<span>([\\s\\S]*?)</span>');
  var m = re.exec(html);
  if (!m) return '';
  return m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// MegaPlay stream extraction
// ---------------------------------------------------------------------------

async function extractStreams(embedUrl) {
  if (embedUrl.indexOf('megaplay') >= 0 || /\/(?:stream)\/[^/]+\/\d+/.test(embedUrl)) {
    var mm = /\/(?:stream)\/[^/]+\/(\d+)/.exec(embedUrl);
    var realid = mm ? mm[1] : null;
    if (!realid) {
      var page = await http.get(embedUrl);
      var rm = /data-realid="(\d+)"/.exec(page.text);
      realid = rm ? rm[1] : null;
    }
    if (realid) {
      // This endpoint refuses anything that does not look like an AJAX call:
      // without X-Requested-With it answers 403 "accepts only AJAX requests".
      var resp = await http.get(MEGA + '/stream/getSources', {
        query: { id: realid },
        headers: {
          Referer: MEGA + '/',
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json, text/javascript, */*; q=0.01',
        },
      });
      var data = resp.json();
      if (!data.enc) throw new Error('Could not read the stream.');
      var file = megaplayFile(data.enc);
      var stream = { url: file, label: 'HLS', headers: { Referer: MEGA + '/' } };
      var subs = [];
      var tracks = data.tracks || [];
      for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].kind === 'captions' && tracks[i].file) {
          subs.push({
            url: tracks[i].file,
            label: tracks[i].label || 'Subtitle',
            headers: { Referer: MEGA + '/' },
          });
        }
      }
      if (subs.length) stream.subtitles = subs;
      return [stream];
    }
  }
  // Fallback: some servers hand back a direct playlist.
  if (/\.m3u8(\?|$)/.test(embedUrl)) {
    return [{ url: embedUrl, label: 'HLS', headers: { Referer: BASE + '/' } }];
  }
  var resp2 = await http.get(embedUrl, { allowErrors: true });
  var m = /https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/.exec(resp2.text || '');
  if (m) return [{ url: m[0], label: 'HLS', headers: { Referer: BASE + '/' } }];
  throw new Error('Could not find a stream for this episode.');
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Filters — anikototheme's Filters.kt
// ---------------------------------------------------------------------------

// The site asks for a genre by the number it files it under, not by name.
var GENRES = [
  { value: '1', label: 'Action' },
  { value: '2', label: 'Adventure' },
  { value: '538', label: 'Cars' },
  { value: '8', label: 'Comedy' },
  { value: '453', label: 'Dementia' },
  { value: '119', label: 'Demons' },
  { value: '62', label: 'Drama' },
  { value: '214', label: 'Ecchi' },
  { value: '3', label: 'Fantasy' },
  { value: '180', label: 'Game' },
  { value: '215', label: 'Harem' },
  { value: '70', label: 'Historical' },
  { value: '222', label: 'Horror' },
  { value: '74', label: 'Isekai' },
  { value: '404', label: 'Josei' },
  { value: '46', label: 'Kids' },
  { value: '203', label: 'Magic' },
  { value: '114', label: 'Martial Arts' },
  { value: '123', label: 'Mecha' },
  { value: '125', label: 'Military' },
  { value: '242', label: 'Music' },
  { value: '57', label: 'Mystery' },
  { value: '162', label: 'Parody' },
  { value: '136', label: 'Police' },
  { value: '73', label: 'Psychological' },
  { value: '28', label: 'Romance' },
  { value: '163', label: 'Samurai' },
  { value: '14', label: 'School' },
  { value: '12', label: 'Sci-Fi' },
  { value: '50', label: 'Seinen' },
  { value: '252', label: 'Shoujo' },
  { value: '235', label: 'Shoujo Ai' },
  { value: '15', label: 'Shounen' },
  { value: '233', label: 'Shounen Ai' },
  { value: '35', label: 'Slice of Life' },
  { value: '124', label: 'Space' },
  { value: '29', label: 'Sports' },
  { value: '16', label: 'Super Power' },
  { value: '9', label: 'Supernatural' },
  { value: '54', label: 'Thriller' },
  { value: '32', label: 'unknown' },
  { value: '58', label: 'Vampire' },
];

var SEASONS = [
  { value: 'fall', label: 'Fall' },
  { value: 'summer', label: 'Summer' },
  { value: 'spring', label: 'Spring' },
  { value: 'winter', label: 'Winter' },
];

var TERM_TYPES = [
  { value: 'Movie', label: 'Movie' },
  { value: 'TV', label: 'TV' },
  { value: 'OVA', label: 'OVA' },
  { value: 'ONA', label: 'ONA' },
  { value: 'Special', label: 'Special' },
  { value: 'Music', label: 'Music' },
];

var STATUSES = [
  { value: 'finished-airing', label: 'Finished Airing' },
  { value: 'currently-airing', label: 'Currently Airing' },
  { value: 'not-yet-aired', label: 'Not Yet Aired' },
];

var LANGUAGES = [
  { value: 'sub', label: 'Sub' },
  { value: 'dub', label: 'Dub' },
];

var RATINGS = [
  { value: 'G', label: 'G - All Ages' },
  { value: 'PG', label: 'PG - Children' },
  { value: 'PG-13', label: 'PG 13 - Teens 13 and Older' },
  { value: 'R', label: 'R - 17+, Violence & Profanity' },
  { value: 'R+', label: 'R+ - Profanity & Mild Nudity' },
  { value: 'Rx', label: 'Rx - Hentai' },
];

var SORTS = [
  { value: 'default', label: 'Default' },
  { value: 'latest-updated', label: 'Latest Updated' },
  { value: 'latest-added', label: 'Latest Added' },
  { value: 'score', label: 'Score' },
  { value: 'name-az', label: 'Name A-Z' },
  { value: 'release-date', label: 'Release Date' },
  { value: 'most-viewed', label: 'Most Viewed' },
  { value: 'number_of_episodes', label: 'Number of episodes' },
];

/** Kotlin builds the year list from next year back to 1980. */
function yearOptions() {
  var years = [];
  var now = new Date().getFullYear();
  for (var year = now + 1; year >= 1980; year--) {
    years.push({ value: String(year), label: String(year) });
  }
  return years;
}

/**
 * The query string for the chosen filters. A list filter repeats its name with
 * brackets — genre[]=1&genre[]=8 — which a flat `query` object cannot hold, so
 * it is written out by hand.
 */
function filterQuery(chosen) {
  var parts = [];
  var lists = [
    ['genre', 'genre'],
    ['season', 'season'],
    ['year', 'year'],
    ['term_type', 'type'],
    ['status', 'status'],
    ['language', 'language'],
    ['rating', 'rating'],
  ];
  for (var i = 0; i < lists.length; i++) {
    var param = lists[i][0];
    var values = chosen[lists[i][1]] || [];
    for (var j = 0; j < values.length; j++) {
      parts.push(encodeURIComponent(param + '[]') + '=' + encodeURIComponent(values[j]));
    }
  }
  var sort = (chosen.sort || [])[0];
  if (sort) parts.push('sort=' + encodeURIComponent(sort));
  return parts.join('&');
}

registerSource({
  browse: async function ({ listing, page }) {
    var path = listing === 'popular' ? '/most-viewed/' : '/latest-updated/';
    var resp = await http.get(BASE + path, { query: { page: String(page) } });
    var doc = resp.document();
    var entries = listEntries(doc);
    return { entries: entries, hasNextPage: maxPage(doc) > page };
  },

  // AnikotoTheme.searchRequest(): the search is the /filter page, which pages
  // like the listings do. Kotlin also sends a "vrf" token it works out from the
  // query (AnimeSuge.vrfEncrypt: RC4, base64url, a character shift and rot13);
  // the site does not currently ask for it, so it is left off here.
  filters: function () {
    return [
      { key: 'genre', title: 'Genre', kind: 'many', options: GENRES },
      { key: 'season', title: 'Season', kind: 'many', options: SEASONS },
      { key: 'year', title: 'Year', kind: 'many', options: yearOptions() },
      { key: 'type', title: 'Type', kind: 'many', options: TERM_TYPES },
      { key: 'status', title: 'Status', kind: 'many', options: STATUSES },
      { key: 'language', title: 'Language', kind: 'many', options: LANGUAGES },
      { key: 'rating', title: 'Rating', kind: 'many', options: RATINGS },
      { key: 'sort', title: 'Sort by', kind: 'one', options: SORTS },
    ];
  },

  search: async function ({ query, page, filters }) {
    var extra = filterQuery(filters || {});
    var url = BASE + '/filter' + (extra ? '?' + extra : '');
    var resp = await http.get(url, {
      query: { keyword: (query || '').trim(), page: String(page) },
      // A page past the last one answers 404 rather than an empty list.
      allowErrors: true,
    });
    if (!resp.ok) return { entries: [], hasNextPage: false };
    var doc = resp.document();
    return { entries: listEntries(doc), hasNextPage: maxPage(doc) > page };
  },

  details: async function ({ id }) {
    var url = id.indexOf('http') === 0 ? id : BASE + id;
    var resp = await http.get(url);
    var doc = resp.document();

    var h1 = doc.selectOne('h1');
    var title = (h1 ? h1.text : id).trim() || id;
    var coverEl = doc.selectOne('meta[property="og:image"]');
    var cover = coverEl ? coverEl.attr('content') : null;

    var descEl = doc.selectOne('div.description .full div') || doc.selectOne('div.description .short div');
    var description = descEl ? descEl.text.trim() : undefined;

    // The Genre row's <span> holds the genre links.
    var genres = [];
    var gm = />Genre:\s*<\/div>\s*<span>([\s\S]*?)<\/span>/.exec(resp.text);
    if (gm) {
      var ga = parseHtml(gm[1], BASE + '/').select('a');
      for (var g = 0; g < ga.length; g++) {
        var gt = ga[g].text.trim();
        if (gt && genres.indexOf(gt) < 0) genres.push(gt);
      }
    }

    var statusRaw = metaText(resp.text, 'Status').toLowerCase();
    var status = 'unknown';
    if (statusRaw.indexOf('airing') >= 0) status = 'ongoing';
    else if (statusRaw.indexOf('complete') >= 0 ||
             statusRaw.indexOf('finished') >= 0) status = 'completed';
    else if (statusRaw.indexOf('hiatus') >= 0) status = 'hiatus';

    // Anime id: the first element carrying data-id.
    var idEl = doc.selectOne('[data-id]');
    var animeId = idEl ? idEl.attr('data-id') : null;

    var units = [];
    if (animeId) {
      var elJson = await http.get(BASE + '/ajax/episode/list/' + animeId, {
        headers: AJAX_HEADERS,
        allowErrors: true,
      });
      var elHtml = elJson.ok ? elJson.json().result : null;
      if (typeof elHtml === 'string') {
        var elDoc = parseHtml(elHtml, BASE + '/');
        var eplinks = elDoc.select('a[data-ids]');
        for (var i = 0; i < eplinks.length; i++) {
          var a = eplinks[i];
          var num = (a.text || a.attr('data-slug') || '').trim();
          var epTitle = (a.attr('title') || a.attr('data-num') || '').trim();
          if (!epTitle || epTitle === num || epTitle.toLowerCase() === ('episode ' + num).toLowerCase()) epTitle = '';
          var label = 'Episode ' + num + (epTitle ? ' - ' + epTitle : '');
          var n = parseFloat(num);
          var u = { id: a.attr('data-ids'), title: label };
          if (!isNaN(n)) u.number = n;
          units.push(u);
        }
        units.sort(function (x, y) {
          var nx = typeof x.number === 'number' ? x.number : Infinity;
          var ny = typeof y.number === 'number' ? y.number : Infinity;
          return nx - ny;
        });
      }
    }

    return {
      id: id,
      type: 'anime',
      title: title,
      cover: cover,
      description: description,
      genres: genres.length ? genres : undefined,
      status: status,
      webUrl: url,
      units: units,
    };
  },

  servers: async function ({ id }) {
    var resp = await http.get(BASE + '/ajax/server/list', {
      query: { servers: id },
      headers: AJAX_HEADERS,
      allowErrors: true,
    });
    var result = resp.ok ? resp.json().result : null;
    if (typeof result !== 'string') return [];
    var doc = parseHtml(result, BASE + '/');
    var servers = [];
    var types = doc.select('div.server-type');
    for (var t = 0; t < types.length; t++) {
      var typeEl = types[t];
      var audio = typeEl.attr('data-type') === 'dub' ? 'dub' : 'sub';
      var items = typeEl.select('div.server[data-link-id]');
      for (var i = 0; i < items.length; i++) {
        var linkId = items[i].attr('data-link-id');
        if (!linkId || linkId.indexOf('://') >= 0) continue;
        servers.push({
          id: linkId,
          name: (items[i].text || '').trim() || ('Server ' + (i + 1)),
          audio: audio,
        });
      }
    }
    return servers;
  },

  streams: async function ({ id, server }) {
    if (!server) throw new Error('No server chosen.');
    var resp = await http.get(BASE + '/ajax/server', {
      query: { get: server },
      headers: AJAX_HEADERS,
    });
    var url = resp.json().result.url;
    if (!url) throw new Error('No stream for this server.');
    return await extractStreams(url);
  },

  locate: function ({ url }) {
    if (url.indexOf('animesuge.cz') < 0) return null;
    var p = animePath(url);
    if (p) return { id: p, type: 'anime' };
    return null;
  },
});

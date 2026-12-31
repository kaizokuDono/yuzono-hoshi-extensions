/// <reference path="../../hoshi.d.ts" />

// AnimeHeaven: server-rendered HTML example (converted from Yuzono's AnimeHeaven.kt).
//
// Shows how a Hoshi extension scrapes HTML pages, extracts episode gate keys,
// passes Cookie + Referer headers to unlock the gate page, filters out decoy
// MP4 URLs, and returns direct MP4 streams.

var BASE = 'https://animeheaven.me';
var PAGE_HEADERS = { Referer: BASE + '/' };

var EPISODE_COUNT_RE = /Episodes:\s*(\d+\+?)/i;
var SCORE_RE = /Score:\s*(\d+(?:\.\d+)?(?:\/10)?)/i;
var GATE_KEY_RE = /^[0-9a-f]{32}$/i;
var GATE_CALL_RE = /gate[ah]\s*\(\s*["']([a-f0-9]{32})["']/i;
var EPISODE_LABEL_RE = /(\d+(?:\.\d+)?)([a-z]*)/i;
var EPISODE_TEXT_RE = /Episode\s*(\d+(?:\.\d+)?[a-z]*)/i;
var VIDEO_TOKEN_RE = /https?:\/\/[a-z0-9.\-]+\/video\.mp4\?[a-f0-9]+&[a-f0-9]{16,}(?:&error\d*)?/gi;

function normalizeAnimeId(id) {
  var s = String(id || '').trim();
  if (s.indexOf('anime.php?') >= 0) {
    return s.split('anime.php?')[1].split('&')[0];
  }
  return s.replace(/^\/+/, '');
}

function parseAnimeCard(el, imageSel, titleSel) {
  var link = el.selectOne('a');
  if (!link) return null;
  var href = link.attr('href') || '';
  if (href.indexOf('anime.php?') < 0) {
    var links = el.select('a');
    link = null;
    for (var i = 0; i < links.length; i++) {
      var h = links[i].attr('href') || '';
      if (h.indexOf('anime.php?') >= 0) {
        link = links[i];
        href = h;
        break;
      }
    }
  }
  if (!link) return null;

  var img = el.selectOne(imageSel);
  var titleEl = el.selectOne(titleSel);
  var title = (titleEl && titleEl.text) || (img && img.attr('alt')) || link.text || '';
  title = title.trim();
  if (!title) return null;

  var entry = {
    id: normalizeAnimeId(href),
    type: 'anime',
    title: title,
  };
  var cover = img ? (img.absUrl('src') || img.attr('src')) : null;
  if (cover) {
    entry.cover = {
      url: resolveUrl(BASE + '/', cover),
      headers: PAGE_HEADERS,
    };
  }
  return entry;
}

function parseChartPage(doc) {
  var cards = doc.select('div.chart.bc1');
  var entries = [];
  for (var i = 0; i < cards.length; i++) {
    var entry = parseAnimeCard(cards[i], 'img.coverimg', 'div.charttitle a');
    if (entry) entries.push(entry);
  }
  return { entries: entries, hasNextPage: false };
}

function parseSearchPage(doc) {
  var cards = doc.select('div.similarimg');
  var entries = [];
  for (var i = 0; i < cards.length; i++) {
    var entry = parseAnimeCard(cards[i], 'img', 'div.similarname a');
    if (entry) entries.push(entry);
  }
  return { entries: entries, hasNextPage: false };
}

function parseEpisodes(doc, animeId) {
  var links = doc.select('a');
  var seen = {};
  var raw = [];

  for (var i = 0; i < links.length; i++) {
    var el = links[i];
    var href = el.attr('href') || '';
    var watch2 = el.selectOne('div.watch2');
    if (href.indexOf('gate.php') < 0 && !watch2) continue;

    var idAttr = (el.attr('id') || '').trim();
    var gateKey = null;
    if (GATE_KEY_RE.test(idAttr)) {
      gateKey = idAttr;
    } else {
      var callSource = (el.attr('onclick') || '') + ' ' + (el.attr('onmouseover') || '');
      var keyMatch = GATE_CALL_RE.exec(callSource);
      if (keyMatch) gateKey = keyMatch[1];
    }
    if (!gateKey) continue;

    var labelText = watch2 ? watch2.text.trim() : '';
    if (!labelText) {
      var tm = EPISODE_TEXT_RE.exec(el.text || '');
      if (tm) labelText = tm[1];
    }
    var lm = EPISODE_LABEL_RE.exec(labelText);
    if (!lm) continue;

    var num = parseFloat(lm[1]);
    if (isNaN(num)) continue;
    var suffix = (lm[2] || '').toLowerCase();
    var version = null;
    if (suffix === 'un') version = 'Uncensored';
    else if (suffix === 'raw') version = 'RAW';
    else if (suffix) version = suffix.toUpperCase();

    var unitId = gateKey + '|' + animeId;
    if (seen[unitId]) continue;
    seen[unitId] = true;

    raw.push({
      id: unitId,
      title: 'Episode ' + String(num) + (version ? ' (' + version + ')' : ''),
      number: num,
      _versionRank: version ? 1 : 0,
    });
  }

  // Hoshi expects first episode first; keep default sub version grouped first.
  raw.sort(function (a, b) {
    if (a._versionRank !== b._versionRank) return a._versionRank - b._versionRank;
    return a.number - b.number;
  });

  var units = [];
  for (var j = 0; j < raw.length; j++) {
    units.push({
      id: raw[j].id,
      title: raw[j].title,
      number: raw[j].number,
    });
  }
  return units;
}

function filterUsable(candidates, gateKey) {
  var needle = '?' + gateKey + '&';
  var seen = {};
  var out = [];
  for (var i = 0; i < candidates.length; i++) {
    var url = candidates[i];
    if (url.indexOf(needle) < 0) continue;
    if (url.indexOf('&bot') >= 0) continue;
    if (seen[url]) continue;
    seen[url] = true;
    out.push(url);
  }
  return out;
}

function findUsableVideos(doc, rawHtml, gateKey) {
  var i;
  var candidates = [];

  var sources = doc.select('video source');
  for (i = 0; i < sources.length; i++) {
    var src = sources[i].absUrl('src') || sources[i].attr('src');
    if (src) candidates.push(src);
  }
  var usable = filterUsable(candidates, gateKey);

  if (!usable.length) {
    candidates = [];
    var links = doc.select('a');
    for (i = 0; i < links.length; i++) {
      var href = links[i].absUrl('href') || links[i].attr('href') || '';
      if (href.indexOf('/video.mp4?') >= 0) candidates.push(href);
    }
    usable = filterUsable(candidates, gateKey);
  }

  if (!usable.length) {
    var normalizedHtml = String(rawHtml || '').replace(/&amp;/g, '&');
    usable = filterUsable(normalizedHtml.match(VIDEO_TOKEN_RE) || [], gateKey);
  }

  // Mirrors flagged with &error go last.
  usable.sort(function (a, b) {
    var ae = a.indexOf('&error') >= 0 ? 1 : 0;
    var be = b.indexOf('&error') >= 0 ? 1 : 0;
    return ae - be;
  });

  return usable;
}

// ---------------------------------------------------------------------------
// Filters — Filters.kt's GenreFilter
// ---------------------------------------------------------------------------

// The label is what is shown; the value is the tag the site files it under,
// which is not always spelled the same ("Space" is filed as "Outer Space").
const genres = [
  { value: '', label: 'All' },
  { value: 'Action', label: 'Action' },
  { value: 'Adventure', label: 'Adventure' },
  { value: 'Based On A Light Novel', label: 'Based On A Light Novel' },
  { value: 'Based On A Manga', label: 'Based On A Manga' },
  { value: 'Comedy', label: 'Comedy' },
  { value: 'Cyberpunk', label: 'Cyberpunk' },
  { value: 'Demons', label: 'Demons' },
  { value: 'Drama', label: 'Drama' },
  { value: 'Ecchi', label: 'Ecchi' },
  { value: 'Family Friendly', label: 'Family Friendly' },
  { value: 'Fantasy', label: 'Fantasy' },
  { value: 'Game Elements', label: 'Game Elements' },
  { value: 'Harem', label: 'Harem' },
  { value: 'Historical', label: 'Historical' },
  { value: 'Horror', label: 'Horror' },
  { value: 'Isekai', label: 'Isekai' },
  { value: 'Japanese Mythology', label: 'Japanese Mythology' },
  { value: 'Josei', label: 'Josei' },
  { value: 'Magic', label: 'Magic' },
  { value: 'Martial Arts', label: 'Martial Arts' },
  { value: 'Mecha', label: 'Mecha' },
  { value: 'Military', label: 'Military' },
  { value: 'Music', label: 'Music' },
  { value: 'Mystery', label: 'Mystery' },
  { value: 'Ninja', label: 'Ninja' },
  { value: 'Parody', label: 'Parody' },
  { value: 'Psychological', label: 'Psychological' },
  { value: 'Reincarnation', label: 'Reincarnation' },
  { value: 'Revenge', label: 'Revenge' },
  { value: 'Rivalries', label: 'Rivalries' },
  { value: 'Romance', label: 'Romance' },
  { value: 'Samurai', label: 'Samurai' },
  { value: 'School Life', label: 'School Life' },
  { value: 'Sci Fi', label: 'Sci-Fi' },
  { value: 'Seinen', label: 'Seinen' },
  { value: 'Shoujo', label: 'Shoujo' },
  { value: 'Shounen', label: 'Shounen' },
  { value: 'Slice Of Life', label: 'Slice of Life' },
  { value: 'Outer Space', label: 'Space' },
  { value: 'Sports', label: 'Sports' },
  { value: 'Superpowers', label: 'Superpowers' },
  { value: 'Supernatural', label: 'Supernatural' },
  { value: 'Thriller', label: 'Thriller' },
  { value: 'Vampires', label: 'Vampires' },
];

registerSource({
  browse: async function ({ listing, page }) {
    if (page > 1) return { entries: [], hasNextPage: false };
    var path = listing === 'latest' ? '/new.php' : '/popular.php';
    var resp = await http.get(BASE + path, { headers: PAGE_HEADERS });
    return parseChartPage(resp.document());
  },

  filters: function () {
    return [{ key: 'genre', title: 'Genre / Tag', kind: 'one', options: genres }];
  },

  // Kotlin's getSearchAnime(): typed words win over the genre, a genre on its
  // own browses /tags.php, and with neither it falls back to the popular list.
  // Every one of those pages is a single page.
  search: async function ({ query, page, filters }) {
    if (page > 1) return { entries: [], hasNextPage: false };

    var q = (query || '').trim();
    if (q) {
      var found = await http.get(BASE + '/search.php', {
        query: { s: q },
        headers: PAGE_HEADERS,
      });
      return parseSearchPage(found.document());
    }

    var genre = ((filters || {}).genre || [])[0];
    if (genre) {
      var tagged = await http.get(BASE + '/tags.php', {
        query: { tag: genre },
        headers: PAGE_HEADERS,
      });
      return parseSearchPage(tagged.document());
    }

    var pop = await http.get(BASE + '/popular.php', { headers: PAGE_HEADERS });
    return parseChartPage(pop.document());
  },

  details: async function ({ id }) {
    var animeId = normalizeAnimeId(id);
    var pageUrl = BASE + '/anime.php?' + animeId;
    var resp = await http.get(pageUrl, { headers: PAGE_HEADERS });
    var doc = resp.document();

    var info = doc.selectOne('div.infodiv');
    var titleEl = info ? info.selectOne('div.infotitle') : null;
    var synEl = info ? info.selectOne('div.infodes') : null;
    var yearEl = info ? info.selectOne('div.infoyear') : null;
    var posterEl = doc.selectOne('img.posterimg');

    var yearText = yearEl ? yearEl.text.trim() : '';
    var epMatch = EPISODE_COUNT_RE.exec(yearText);
    var epCount = epMatch ? epMatch[1] : '';
    var status = 'unknown';
    if (epCount.charAt(epCount.length - 1) === '+') status = 'ongoing';
    else if (epCount) status = 'completed';

    var genres = [];
    if (info) {
      var tagEls = info.select('div.infotags .boxitem');
      for (var i = 0; i < tagEls.length; i++) {
        var g = tagEls[i].text.trim();
        if (g && genres.indexOf(g) < 0) genres.push(g);
      }
    }

    var scoreMatch = SCORE_RE.exec(yearText);
    var descParts = [];
    if (scoreMatch) descParts.push('Score: ' + scoreMatch[1]);
    if (synEl && synEl.text.trim()) descParts.push(synEl.text.trim());
    if (yearText) descParts.push(yearText);

    var details = {
      id: animeId,
      type: 'anime',
      title: (titleEl && titleEl.text.trim()) || animeId,
      description: descParts.length ? descParts.join('\n\n') : undefined,
      genres: genres.length ? genres : undefined,
      status: status,
      webUrl: pageUrl,
      units: parseEpisodes(doc, animeId),
    };
    var poster = posterEl ? (posterEl.absUrl('src') || posterEl.attr('src')) : null;
    if (poster) {
      details.cover = {
        url: resolveUrl(BASE + '/', poster),
        headers: PAGE_HEADERS,
      };
    }
    return details;
  },

  streams: async function ({ id }) {
    var parts = String(id || '').split('|');
    var gateKey = parts[0];
    var animeId = parts[1] || '';
    if (!GATE_KEY_RE.test(gateKey)) {
      throw new Error('Invalid AnimeHeaven episode key.');
    }

    var animeReferer = animeId ? BASE + '/anime.php?' + animeId : BASE + '/';
    var resp = await http.get(BASE + '/gate.php', {
      headers: {
        Cookie: 'key=' + gateKey,
        Referer: animeReferer,
      },
    });
    var urls = findUsableVideos(resp.document(), resp.text, gateKey);
    if (!urls.length) {
      throw new Error('Could not find a playable stream URL on AnimeHeaven.');
    }

    var streams = [];
    for (var i = 0; i < urls.length; i++) {
      var u = urls[i];
      var hostMatch = /^https?:\/\/([^./]+)/i.exec(u);
      var serverName = hostMatch ? hostMatch[1] : 'server';
      streams.push({
        url: u,
        label: 'Server ' + (i + 1) + ' (' + serverName + ')',
        headers: {
          Origin: BASE,
          Referer: BASE + '/',
        },
      });
    }
    return streams;
  },

  locate: function ({ url }) {
    var m = /animeheaven\.me\/anime\.php\?([a-z0-9]+)/i.exec(url || '');
    if (m) return { id: m[1], type: 'anime' };
    return null;
  },
});

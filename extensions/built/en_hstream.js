/// <reference path="../../hoshi.d.ts" />

// hstream.moe — ported from Yuzono's Hstream.kt.
//
// The player is a two-step affair. The episode page sets a Laravel session and
// an XSRF-TOKEN cookie, and carries the episode's own id in a hidden input.
// Posting both to /player/api gives back the hosts the video sits on and the
// path to it, and the file itself is then a plain address:
//
//   <domain>/<stream path>/x264.720p.mp4      a finished file
//   <domain>/<stream path>/<height>/manifest.mpd   the same, as DASH
//
// The token has to be sent as a header AND the session cookie has to go with
// it, or Laravel answers "CSRF token mismatch".
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularAnime(page)   -> browse({ listing: 'popular' })  order=view-count
//   getLatestUpdates(page)  -> browse({ listing: 'latest' })   order=recently-uploaded
//   getSearchAnime(...)     -> search()                        /search?s=…
//   fetchAnimeUpdate()      -> details()
//   episodesParse()         -> the units of details()
//   fetchHosterList()       -> streams()

const base = 'https://hstream.moe';
const fileHeaders = { Referer: base + '/' };

// Kotlin strips the "Episode 3" tail off the picture's alt text.
const episodeWords = /\s*(?:\|\s*)?(?:Episode|Ep\.?)\s*\d+\s*$/i;

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/**
 * Kotlin's popularAnimeFromElement(). Every card on this site is an episode, so
 * the series it belongs to is the address with the "-<number>" tail cut off.
 */
function entriesOf(doc) {
  const entries = [];
  const seen = {};
  for (const link of doc.select('div.items-center div.w-full > a')) {
    const href = link.attr('href');
    if (!href) continue;
    const path = href.replace(/\/+$/, '');
    const cut = path.lastIndexOf('-');
    if (cut < 0) continue;
    const showPath = path.slice(0, cut) + '/';
    const episodeNumber = path.slice(cut + 1);
    if (seen[showPath]) continue;
    seen[showPath] = true;

    const img = link.selectOne('img');
    if (!img) continue;
    const title = String(img.attr('alt') || '').replace(episodeWords, '').trim();
    if (!title) continue;

    // The cover of a series is next to the episode's own picture.
    const src = img.absUrl('src') || '';
    const folder = src.slice(0, src.lastIndexOf('/'));

    entries.push({
      id: showPath.replace(/^https?:\/\/[^/]+/, ''),
      type: 'anime',
      title: title,
      cover: folder ? { url: folder + '/cover-ep-' + episodeNumber + '.webp', headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** Kotlin: "span[aria-current] + a" — the link after the current page. */
function hasNextPage(doc) {
  return doc.selectOne('span[aria-current] + a') !== null;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    const doc = (await http.get(base + '/search', {
      query: {
        order: listing === 'popular' ? 'view-count' : 'recently-uploaded',
        page: String(page),
      },
    })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  filters: function () {
    return [
      {
        key: 'order',
        title: 'Order by',
        kind: 'one',
        options: [
          { value: 'recently-uploaded', label: 'Recently uploaded' },
          { value: 'view-count', label: 'View count' },
          { value: 'recently-released', label: 'Recently released' },
          { value: 'alphabetical', label: 'Alphabetical' },
        ],
      },
    ];
  },

  search: async function ({ query, page, filters }) {
    const order = ((filters || {}).order || ['view-count'])[0];
    const doc = (await http.get(base + '/search', {
      query: { s: (query || '').trim(), order: order, page: String(page) },
    })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  details: async function ({ id }) {
    const showPath = String(id).replace(/\/+$/, '');
    const doc = (await http.get(base + id)).document();

    const main = doc.selectOne('div.flex-1');
    const titleEl = main
      ? main.selectOne('h1 span') || main.selectOne('h1')
      : doc.selectOne('h1');
    const coverEl = doc.selectOne('div.hidden.shrink-0 img') || doc.selectOne('img');
    const authorEl = main ? main.selectOne('div.mt-4.flex.flex-wrap a') : null;
    const descEl =
      doc.selectOne('h2:contains(Description) + p') ||
      doc.selectOne('div.border-t p.leading-relaxed');

    const genres = [];
    for (const link of doc.select('h2:contains(Genres) + div a')) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    // Every episode of a series is the series' own path with "-<number>" after
    // it, so they are picked out of the links on the page.
    const units = [];
    const seen = {};
    for (const link of doc.select('a[href]')) {
      const href = link.absUrl('href');
      if (!href) continue;
      const path = href.replace(/^https?:\/\/[^/]+/, '').replace(/\/+$/, '');
      if (path.indexOf(showPath + '-') !== 0) continue;
      const numberText = path.slice(showPath.length + 1);
      const number = parseFloat(numberText);
      if (isNaN(number) || seen[path]) continue;
      seen[path] = true;
      units.push({ id: path, title: 'Episode ' + numberText, number: number });
    }
    units.sort(function (a, b) { return a.number - b.number; });

    return {
      id: id,
      type: 'anime',
      title: titleEl ? titleEl.text : id,
      cover: coverEl ? { url: coverEl.absUrl('src'), headers: fileHeaders } : undefined,
      description: descEl && descEl.text ? descEl.text : undefined,
      author: authorEl && authorEl.text ? authorEl.text : undefined,
      genres: genres.length ? genres : undefined,
      // Kotlin marks every title here as finished.
      status: 'completed',
      webUrl: base + id,
      units: units,
    };
  },

  streams: async function ({ id }) {
    const episodeUrl = base + id;
    // This request is what sets the session and the token.
    const page = await http.get(episodeUrl);
    const doc = page.document();

    const cookies = page.headers['set-cookie'] || page.headers['Set-Cookie'] || '';
    const tokenMatch = /XSRF-TOKEN=([^;,\s]+)/.exec(cookies);
    if (!tokenMatch) throw new Error('hstream did not hand out a token for this episode.');
    // The cookie is stored percent-encoded; Laravel wants it plain in the header.
    const token = decodeURIComponent(tokenMatch[1]);

    const idInput = doc.selectOne('input#e_id');
    const episodeId = idInput ? idInput.attr('value') : null;
    if (!episodeId) throw new Error('hstream did not say which episode this is.');

    const response = await http.post(base + '/player/api', {
      json: { episode_id: episodeId },
      headers: {
        Referer: episodeUrl,
        Origin: base,
        'X-Requested-With': 'XMLHttpRequest',
        'X-XSRF-TOKEN': token,
      },
      allowErrors: true,
    });
    if (!response.ok) {
      throw new Error('hstream refused the player request (' + response.status + ').');
    }

    const data = response.json();
    const domains = (data.stream_domains || []).filter(function (domain) {
      return /^https:\/\//.test(domain);
    });
    const streamPath = data.stream_url;
    if (!domains.length || !streamPath) throw new Error('hstream gave no video for this episode.');

    // A finished mp4 plays anywhere; the DASH manifests are offered after it.
    const heights = [720, 1080];
    if (data.resolution === '4k') heights.push(2160);

    const subtitles = [{ url: domains[0] + '/' + streamPath + '/eng.ass', label: 'English', language: 'en', headers: fileHeaders }];

    const streams = [];
    for (let i = 0; i < domains.length; i++) {
      const folder = domains[i] + '/' + streamPath;
      const server = domains.length > 1 ? ' (server ' + (i + 1) + ')' : '';

      streams.push({
        url: folder + '/x264.720p.mp4',
        label: '720p' + server,
        height: 720,
        headers: fileHeaders,
        subtitles: subtitles,
      });
      for (const height of heights) {
        streams.push({
          url: folder + '/' + height + '/manifest.mpd',
          label: height + 'p DASH' + server,
          height: height,
          headers: fileHeaders,
          subtitles: subtitles,
        });
      }
    }
    return streams;
  },

  locate: function ({ url }) {
    const match = /^https?:\/\/(?:www\.)?hstream\.moe(\/hentai\/[^/?#]+?)(?:-\d+)?\/?$/.exec(url || '');
    return match ? { id: match[1] + '/', type: 'anime' } : null;
  },
});

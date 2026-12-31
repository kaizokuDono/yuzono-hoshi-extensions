/// <reference path="../../hoshi.d.ts" />

// ReAnime: an anime catalogue with a clean JSON API.
//
// Browsing, search, details and episode lists work. Streaming is not possible
// because the actual video is behind FlixCloud's WebAssembly + AES encryption
// that Hoshi's sandbox cannot decode.  The `streams()` function explains this.

const base = 'https://reanime.cz';
const api = base + '/api/v1';

// The "latest aired" list is walked with a cursor rather than a page number, so
// the cursor of the next page is kept between calls, as ReAnime.kt does with
// nextLatestCursor. Asking for page 1 starts again from the top.
let nextLatestCursor = null;

function titleOf(t) {
  return t.english || t.romaji || t.user_preferred || '';
}

function coverOf(ci) {
  return ci.extra_large || ci.large || ci.medium || '';
}

/** SearchItemDto.toSAnime(): one row of any of the lists. */
function entry(item) {
  return {
    id: item.anime_id,
    type: 'anime',
    title: titleOf(item.title),
    cover: coverOf(item.cover_image || {}),
  };
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Filters — Filters.kt
// ---------------------------------------------------------------------------

const SORTS = [
  { value: '', label: 'Relevance' },
  { value: 'popularity_desc', label: 'Popularity' },
  { value: 'score_desc', label: 'Score' },
  { value: 'year_desc', label: 'Year' },
];

const FORMATS = [
  { value: '', label: 'Any' },
  { value: 'TV', label: 'TV' },
  { value: 'MOVIE', label: 'Movie' },
  { value: 'SPECIAL', label: 'Special' },
  { value: 'OVA', label: 'OVA' },
  { value: 'ONA', label: 'ONA' },
  { value: 'MUSIC', label: 'Music' },
];

const STATUSES = [
  { value: '', label: 'Any' },
  { value: 'Finished', label: 'Finished' },
  { value: 'Releasing', label: 'Releasing' },
  { value: 'Not Yet Released', label: 'Not Yet Released' },
  { value: 'Cancelled', label: 'Cancelled' },
];

const SEASONS = [
  { value: '', label: 'Any' },
  { value: 'WINTER', label: 'Winter' },
  { value: 'SPRING', label: 'Spring' },
  { value: 'SUMMER', label: 'Summer' },
  { value: 'FALL', label: 'Fall' },
];

const ORIGINS = [
  { value: '', label: 'Any' },
  { value: 'JP', label: 'Japan' },
  { value: 'KR', label: 'South Korea' },
  { value: 'CN', label: 'China' },
  { value: 'TW', label: 'Taiwan' },
];

const RATINGS = [
  { value: '', label: 'Any' },
  { value: 'G', label: 'G' },
  { value: 'PG', label: 'PG' },
  { value: 'PG-13', label: 'PG-13' },
  { value: 'R', label: 'R' },
  { value: 'R+', label: 'R+' },
  { value: 'Rx', label: 'Rx' },
];

// Kotlin sorts these case-insensitively.
const GENRES = [
  'Action', 'Action & Adventure', 'Adventure', 'Animation', 'Avant Garde',
  'Award Winning', 'Boys Love', 'Comedy', 'Drama', 'Ecchi', 'Erotica',
  'Family', 'Fantasy', 'Girls Love', 'Gourmet', 'Hentai', 'Horror',
  'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance',
  'Sci-Fi', 'Sci-Fi & Fantasy', 'Science Fiction', 'Slice of Life', 'Sports',
  'Supernatural', 'Suspense', 'Thriller',
];

/** Kotlin builds the year list from this year back to 1977. */
function yearOptions() {
  const years = [{ value: '', label: 'Any' }];
  const now = new Date().getFullYear();
  for (let year = now; year >= 1977; year--) {
    years.push({ value: String(year), label: String(year) });
  }
  return years;
}

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'popular') {
      // ReAnime.kt popularRequest(): /search sorted by popularity, 36 at a time.
      var limit = 36;
      var offset = (page - 1) * limit;
      var response = await http.get(api + '/search', {
        query: { sort: 'popularity_desc', limit: String(limit), offset: String(offset) },
      });
      var body = response.json();
      var entries = (body.results || []).map(entry);
      return { entries: entries, hasNextPage: offset + limit < (body.total || 0) };
    }

    // ReAnime.kt latestRequest(): a separate endpoint, walked by cursor.
    // /search has no "newest" sort — asking for one gives the popular list
    // again, which is why latest used to show the same titles as popular.
    if (page === 1) nextLatestCursor = null;
    var query = { limit: '12', lang: 'en' };
    if (page > 1) {
      // Without a cursor the endpoint starts from the top again, so a page it
      // cannot reach is better reported as empty.
      if (!nextLatestCursor) return { entries: [], hasNextPage: false };
      query.cursor = nextLatestCursor;
    }
    var latest = await http.get(api + '/home/latest-aired', { query: query });
    var data = latest.json();
    nextLatestCursor = data.next_cursor || null;
    return {
      entries: (data.data || []).map(entry),
      hasNextPage: !!data.has_more && !!nextLatestCursor,
    };
  },

  filters: function () {
    return [
      { key: 'sort', title: 'Sort By', kind: 'one', options: SORTS },
      { key: 'format', title: 'Format', kind: 'one', options: FORMATS },
      { key: 'status', title: 'Airing Status', kind: 'one', options: STATUSES },
      { key: 'season', title: 'Season', kind: 'one', options: SEASONS },
      { key: 'year', title: 'Year', kind: 'one', options: yearOptions() },
      { key: 'country', title: 'Origin', kind: 'one', options: ORIGINS },
      { key: 'rating', title: 'Rating', kind: 'one', options: RATINGS },
      { key: 'genre', title: 'Genres', kind: 'many', options: GENRES },
    ];
  },

  // ReAnime.kt searchRequest(): 36 at a time, with each chosen filter added as
  // its own query parameter. Several genres go in one comma-separated value.
  search: async function ({ query, page, filters }) {
    var chosen = filters || {};
    var limit = 36;
    var offset = (page - 1) * limit;
    var search = { limit: String(limit), offset: String(offset) };
    if (query) search.q = query;

    var singles = ['sort', 'format', 'status', 'season', 'year', 'country', 'rating'];
    for (var i = 0; i < singles.length; i++) {
      var value = (chosen[singles[i]] || [])[0];
      if (value) search[singles[i]] = value;
    }
    var genres = chosen.genre || [];
    if (genres.length) search.genre = genres.join(',');

    var response = await http.get(api + '/search', { query: search });
    var body = response.json();
    return {
      entries: (body.results || []).map(entry),
      hasNextPage: offset + limit < (body.total || 0),
    };
  },

  details: async function ({ id }) {
    var response = await http.get(base + '/api/v1/anime/' + encodeURIComponent(id));
    var a = response.json();
    var epResponse = await http.get(base + '/api/v1/anime/' + encodeURIComponent(id) + '/episodes');
    var epData = epResponse.json();
    var episodes = epData.data || [];

    // Status.
    var statusText = (a.status || '').toUpperCase();
    var status = statusText === 'FINISHED' || statusText === 'FINISHED'
      ? 'completed'
      : statusText === 'RELEASING'
      ? 'ongoing'
      : statusText === 'NOT_YET_RELEASED' || statusText === 'NOT YET RELEASED'
      ? 'unknown'
      : statusText === 'CANCELLED' || statusText === 'HIATUS'
      ? 'hiatus'
      : 'unknown';

    // Studo names as author.
    var studios = a.studios || [];
    var author = '';
    for (var i = 0; i < studios.length; i++) {
      if (author) author += ', ';
      author += studios[i].name;
    }

    var anilistId = a.anilist_id;
    var units = [];
    for (var j = 0; j < episodes.length; j++) {
      var ep = episodes[j];
      if (!ep.playable && ep.playable !== undefined) continue;
      units.push({
        // Encode the anilist_id so that servers() can find it.
        id: anilistId + '/' + ep.episode_number,
        title: ep.title || 'Episode ' + ep.episode_number,
        number: ep.episode_number,
        publishedAt: (ep.aired || '').slice(0, 10) || undefined,
      });
    }

    return {
      id: id,
      type: 'anime',
      title: titleOf(a.title) || id,
      cover: coverOf(a.cover_image || a.banner_image || {}),
      description: a.description || undefined,
      author: author || undefined,
      genres: a.genres || undefined,
      status: status,
      webUrl: base + '/anime/' + id,
      units: units,
    };
  },

  servers: async function ({ id }) {
    // id is "anilistId/episodeNumber".
    var parts = id.split('/');
    if (parts.length < 2) return [];
    var anilistId = parts[0];
    var epNumber = parts[1];
    try {
      var response = await http.get(base + '/api/flix/' + anilistId + '/' + epNumber);
      var body = response.json();
      if (!body.success) return [];
      var raw = body.servers || [];
      var servers = [];
      for (var i = 0; i < raw.length; i++) {
        var s = raw[i];
        servers.push({
          id: s.dataLink,
          name: s.serverName,
          audio: s.dataType === 'dub' ? 'dub' : 'sub',
        });
      }
      return servers;
    } catch (e) {
      return [];
    }
  },

  streams: async function () {
    throw new Error(
      "ReAnime streams are behind FlixCloud's WebAssembly + AES encryption and " +
      'cannot be played in Hoshi. Use the catalogue to browse, search and find ' +
      'episodes, then watch them in your browser.',
    );
  },

  locate: function ({ url }) {
    // Match /anime/psyren-9qpamm and /watch/psyren-9qpamm
    var m = /\/(?:anime|watch)\/([a-z0-9-]+)/.exec(url);
    if (m && url.indexOf('reanime.cz') >= 0) return { id: m[1], type: 'anime' };
    return null;
  },
});
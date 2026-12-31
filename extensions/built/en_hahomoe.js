/// <reference path="../../hoshi.d.ts" />

// haho.moe — ported from Yuzono's HahoMoe.kt + HahoMoeFilters.kt.
//
// A rare thing among anime sites: the player is plain HTML. An episode page
// holds an <iframe>, and that frame holds <source> tags pointing straight at
// the video files, one per quality. No encryption, no player API.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularAnime(page)   -> browse({ listing: 'popular' })  /anime?s=vdy-d
//   getLatestUpdates(page)  -> browse({ listing: 'latest' })   /anime?s=rel-d
//   getSearchAnime(...)     -> search()   /anime?q=…&s=<order><direction>
//   getFilterList()         -> filters()
//   fetchAnimeUpdate()      -> details()
//   fetchEpisodeList()      -> the units of details(), following the pager
//   fetchHosterList()       -> streams()
//
// Kotlin sorts its episodes newest first; Hoshi wants the first one first, so
// they are ordered by number here.

const base = 'https://haho.moe';
// Kotlin sets a loop-view cookie so the listings come back as thumbnails,
// which is the layout its selectors expect.
const siteHeaders = { Cookie: 'loop-view=thumb' };

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** The site path of a link: /anime/yutcbp1j */
function pathOf(link) {
  const href = link.absUrl('href');
  if (!href) return null;
  const match = /^https?:\/\/[^/]+(\/[^?#]*)/.exec(href);
  return match ? match[1].replace(/\/$/, '') : null;
}

/**
 * Kotlin's parseAnimesPage(). The id keeps the "?s=srt-d" that Kotlin appends,
 * because that is what makes the episode list come back in order.
 */
function entriesOf(doc) {
  const entries = [];
  for (const link of doc.select('ul.anime-loop.loop > li > a')) {
    const id = pathOf(link);
    if (!id) continue;
    const titleEl = link.selectOne('div.label > span') || link.selectOne('div span.thumb-title');
    const img = link.selectOne('img');
    // The alt text is the plain title; the label also carries rating and views.
    const title = (titleEl && titleEl.text) || (img && img.attr('alt')) || '';
    if (!title) continue;
    entries.push({
      id: id,
      type: 'anime',
      title: title,
      cover: img ? img.absUrl('src') : undefined,
    });
  }
  return entries;
}

/** Kotlin: document.selectFirst("ul.pagination li.page-item a[rel=next]") */
function hasNextPage(doc) {
  return doc.selectOne('ul.pagination li.page-item a[rel=next]') !== null;
}

// ---------------------------------------------------------------------------
// Filters — HahoMoeFilters.kt
// ---------------------------------------------------------------------------

// The site's own sort keys. The direction is a letter glued on the end:
// "a" ascending, "d" descending.
const ORDERS = [
  { value: 'az-', label: 'Alphabetical' },
  { value: 'rel-', label: 'Released' },
  { value: 'add-', label: 'Added' },
  { value: 'bkm-', label: 'Bookmarked' },
  { value: 'rtg-', label: 'Rated' },
  { value: 'vtt-', label: 'Popular' },
  { value: 'vdy-', label: 'Popular Today' },
  { value: 'vwk-', label: 'Popular This Week' },
  { value: 'vmt-', label: 'Popular This Month' },
  { value: 'vyr-', label: 'Popular This Year' },
];

const DIRECTIONS = [
  { value: 'd', label: 'Descending' },
  { value: 'a', label: 'Ascending' },
];

// Every tag the site files its titles under, as HahoMoeFilters.kt lists them.
// They go into the query as "genre:<tag>", or "-genre:<tag>" to rule one out.
const TAGS = [
  '3D CG animation', 'absurdist humour', 'action', 'action game',
  'adapted into Japanese movie', 'adapted into JDrama', 'adapted into other media', 'adults are useless',
  'adventure', 'Africa', 'age difference romance', 'ahegao',
  'air force', 'Akihabara', 'alcohol', 'alien',
  'alien invasion', 'all-boys school', 'all-girls school', 'alternating animation style',
  'alternative past', 'alternative present', 'Americas', 'amnesia',
  'anal', 'anal fingering', 'anal pissing', 'android',
  'angel', 'angst', 'animal abuse', 'animal protagonist',
  'Animerama', 'anthropomorphism', 'aphrodisiac', 'archery',
  'Asia', 'ass-kicking girls', 'assjob', 'association football',
  'attempted rape', 'aunt-nephew incest', 'autofellatio', 'autumn',
  'bad cooking', 'Bakumatsu - Meiji Period', 'baseball', 'basketball',
  'BDSM', 'be careful what you wish for', 'bestiality', 'betrayal',
  'bishoujo', 'bishounen', 'bitter-sweet', 'black humour',
  'blackmail', 'board games', 'body and host', 'body exchange',
  'body takeover', 'bondage', 'borderline porn', 'boxing',
  'boy meets girl', 'brainwashing', 'branching story', 'breast expansion',
  'breast fondling', 'breasts', 'brother-sister incest', 'Buddhism',
  'bukkake', 'bullying', 'call my name', 'calling your attacks',
  'car crash', 'cast', 'castaway', 'catholic school',
  'censored uncensored version', 'cervix penetration', 'CG collection', 'CGI',
  'cheating', 'chikan', 'child abuse', 'China',
  'Christianity', 'classical music', 'cockring', 'collateral damage',
  'colour coded', 'combat', 'comedy', 'coming of age',
  'competition', 'conspiracy', 'contemporary fantasy', 'content indicators',
  'contraband', 'cooking', 'cops', 'corrupt church',
  'corrupt nobility', 'cosplaying', 'countryside', 'cram school',
  'creampie', 'crime', 'cross-dressing', 'cum play',
  'cum swapping', 'cunnilingus', 'curse', 'cyberpunk',
  'cybersex', 'cyborg', 'daily life', 'damsel in distress',
  'dancing', 'dark', 'dark atmosphere', 'dark elf',
  'dark fantasy', 'dark-skinned girl', 'death', 'defeat means friendship',
  'deflowering', 'deity', 'delinquent', 'dementia',
  'demon', 'demon hunt', 'demonic power', 'DESCRIPTION NEEDS IMPROVEMENT',
  'desert', 'despair', 'detective', 'dildos - vibrators',
  'disaster', 'discontinued', 'disturbing', 'divorce',
  'doggy style', 'dominatrix', 'double fellatio', 'double penetration',
  'double-sided dildo', 'doujin', 'dragon', 'drastic change of life',
  'dreams', 'dreams and reality', 'drugs', 'dungeon',
  'dutch wife', 'dynamic', 'dysfunctional family', 'dystopia',
  'Earth', 'earthquake', 'eating of humans', 'ecchi',
  'Egypt', 'elements', 'elf', 'emotions awaken superpowers',
  'ending', 'enema', 'Engrish', 'enjo-kousai',
  'enjoyable rape', 'entertainment industry', 'episodic', 'erotic asphyxiation',
  'erotic game', 'erotic torture', 'Europe', 'European stylised',
  'everybody dies', 'everybody has sex', 'evil military', 'excessive censoring',
  'exhibitionism', 'exorcism', 'experimental animation', 'extrasensory perception',
  'eye penetration', 'faceless background characters', 'facesitting', 'facial distortion',
  'fairy', 'fake relationship', 'family life', 'family without mother',
  'fantasy', 'father-daughter incest', 'felching', 'fellatio',
  'female protagonist', 'female rapes female', 'female student', 'female teacher',
  'femdom', 'feminism', 'fetishes', 'feudal warfare',
  'FFM threesome', 'fictional location', 'fighting', 'fingering',
  'fire', 'first love', 'fishing', 'fisting',
  'foot fetish', 'footage reuse', 'footjob', 'forbidden love',
  'foreskin sex', 'foursome', 'France', 'French kiss',
  'friendship', 'full HD version available', 'funny expressions', 'futa x female',
  'futa x futa', 'futa x male', 'futanari', 'future',
  'Gainax bounce', 'game', 'gang bang', 'gang rape',
  'gangs', 'gender bender', 'genetic modification', 'Germany',
  'ghost', 'ghost hunting', 'giant insects', 'gigantic breasts',
  'girl rapes girl', 'girly tears', 'glory hole', 'go',
  'god is a girl', 'gokkun', 'golden shower', 'gore',
  'grandiose displays of wealth', 'Greek mythology', 'groping', 'group love',
  'gunfights', 'guro', 'gymnastics', 'half-length episodes',
  'handjob', 'happy ending', 'harem', 'heaven',
  'hell', 'henshin', 'heroic sacrifice', 'hidden agenda',
  'hidden vibrator', 'high fantasy', 'high school', 'historical',
  'Hong Kong', 'horny nosebleed', 'horror', 'hospital',
  'hostage situation', 'housewives', 'human cannibalism', 'human enhancement',
  'human experimentation', 'human sacrifice', 'human-android love', 'humanoid alien',
  'hyperspace mallet', 'i got a crush on you', 'ice skating', 'idol',
  'immortality', 'imperial stormtrooper marksmanship academy', 'important haircut', 'impregnation',
  'impregnation with larvae', 'improbable physics', 'in medias res', 'incest',
  'India', 'infidelity', 'Injuu Hentai Series', 'inter-dimensional schoolgirl',
  'intercrural sex', 'internal shots', 'isekai', 'island',
  'Japan', 'Japanese mythology', 'jealousy', 'Journey to the West',
  'just as planned', 'juujin', 'kamikaze', 'kendo',
  'kidnapping', 'killing criminals', 'Korea', 'lactation',
  'large breasts', 'law and order', 'library', 'light-hearted',
  'lingerie', 'live-action imagery', 'loli', 'long episodes',
  'love between enemies', 'love polygon', 'macabre', 'mafia',
  'magic', 'magic circles', 'magic weapons', 'magical girl',
  'maid', 'main character dies', 'maintenance tags', 'male protagonist',
  'male rape victim', 'mammary intercourse', 'manga', 'manipulation',
  'martial arts', 'massacre', 'master-servant relationship', 'master-slave relation',
  'masturbation', 'mecha', 'mechanical tentacle', 'medium awareness',
  'merchandising show', 'mermaid', 'meta tags', 'Middle East',
  'middle school', 'military', 'military is useless', 'mind fuck',
  'misunderstanding', 'MMF threesome', 'MMM threesome', 'molestation',
  'money', 'monster of the week', 'mother-daughter incest', 'mother-son incest',
  'movie', 'multi-anime projects', 'multi-segment episodes', 'multiple couples',
  'murder', 'murder of family members', 'music', 'musical band',
  'mutation', 'mutilation', 'mystery', 'mythology',
  'Nagasaki', 'narration', 'navel fuck', 'navy',
  'nearly almighty protagonist', 'necrophilia', 'nervous breakdown', 'netorare',
  'netori', 'new', 'ninja', 'nipple penetration',
  'non-linear', 'Norse mythology', 'nostril hook', 'not for kids',
  'novel', 'nudity', 'nun', 'nurse',
  'nurse office', 'nyotaimori', 'occult', 'occupation and career',
  'ocean', 'off-model animation', 'office lady', 'older female younger male',
  'omnibus format', 'onahole', 'One Thousand and One Nights', 'onmyoudou',
  'open-ended', 'oral', 'orgasm denial', 'orgy',
  'origin', 'original work', 'otaku culture', 'other planet',
  'out-of-body experience', 'outdoor sex', 'oyakodon', 'painting',
  'pantsu', 'panty theft', 'pantyjob', 'paper clothes',
  'parallel world', 'parasite', 'parental abandonment', 'parody',
  'parricide', 'past', 'pegging', 'performance',
  'photographic backgrounds', 'photography', 'pillory', 'piloted robot',
  'pirate', 'place', 'plot continuity', 'plot twists',
  'plot with porn', 'point of view', 'police', 'police are useless',
  'pornography', 'post-apocalyptic', 'poverty', 'power corrupts',
  'power suit', 'predominantly adult cast', 'predominantly female cast', 'predominantly male cast',
  'pregnant sex', 'present', 'prison', 'promise',
  'prostate massage', 'prostitution', 'proxy battles', 'psychoactive drugs',
  'psychological', 'psychological manipulation', 'psychological sexual abuse', 'public sex',
  'pussy sandwich', 'rape', 'real-world location', 'rebellion',
  'recycled animation', 'red-light district', 'reincarnation', 'religion',
  'remastered version available', 'restaurant', 'revenge', 'reverse harem',
  'reverse spitroast', 'reverse trap', 'rimming', 'rivalry',
  'robot', 'romance', 'rotten world', 'RPG',
  'rugby', 'running gag', 'safer sex', 'sakura',
  'samurai', 'scat', 'school clubs', 'school dormitory',
  'school for the rich elite', 'school life', 'science fiction', 'scissoring',
  'season', 'Secret Anima', 'Secret Anima Series', 'seiyuu',
  'self-parody', 'setting', 'sex', 'sex change',
  'sex doll', 'sex tape', 'sex toys', 'sex while on the phone',
  'sexual abuse', 'sexual fantasies', 'shibari', 'Shinjuku',
  'shinsengumi', 'shipboard', 'short episodes', 'short movie',
  'short story collection', 'shota', 'shoujo ai', 'shounen ai',
  'sibling rivalry', 'sibling yin yang', 'sister-sister incest', 'sixty-nine',
  'skimpy clothing', 'slapstick', 'slavery', 'sleeping sex',
  'slide show animation', 'slow when it comes to love', 'slums', 'small breasts',
  'soapland', 'social class issues', 'social commentary', 'softball',
  'some weird shit goin` on', 'South Korean production', 'space', 'space pirates',
  'space travel', 'spacing out', 'spanking', 'special squads',
  'speculative fiction', 'spellcasting', 'spirit realm', 'spirits',
  'spiritual powers', 'spitroast', 'sports', 'spring',
  'squirting', 'stand-alone movie', 'stereotypes', 'stomach bulge',
  'stomach stretch', 'storytelling', 'strapon', 'strappado',
  'strappado bondage', 'strong female lead', 'strong male lead', 'student government',
  'submission', 'succubus', 'sudden girlfriend appearance', 'sudden naked girl appearance',
  'suicide', 'sumata', 'summer', 'summoning',
  'super deformed', 'super power', 'superhero', 'surreal',
  'survival', 'suspension bondage', 'swimming', 'swordplay',
  'table tennis', 'tales', 'tank warfare', 'teacher x student',
  'technical aspects', 'tennis', 'tentacle', 'the arts',
  'the power of love', 'themes', 'thievery', 'thigh sex',
  'Three Kingdoms', 'threesome', 'threesome with sisters', 'thriller',
  'throat fucking', 'time', 'time loop', 'time travel',
  'Tokugawa period', 'Tokyo', 'torture', 'tournament',
  'track and field', 'tragedy', 'tragic beginning', 'training',
  'transforming craft', 'transforming weapons', 'trap', 'trapped',
  'triple penetration', 'tropes', 'tsunami', 'TV censoring',
  'twincest', 'ukiyo-e', 'uncle-niece incest', 'undead',
  'under one roof', 'unexpected inheritance', 'uniform fetish', 'unintentional comedy',
  'United States', 'university', 'unrequited love', 'unrequited shounen ai',
  'unsorted', 'urethra penetration', 'urination', 'urophagia',
  'vampire', 'Vanilla Series', 'video game development', 'violence',
  'violent retribution for accidental infringement', 'virtual world', 'visible aura', 'visual novel',
  'volleyball', 'voyeurism', 'waitress', 'wakamezake',
  'wardrobe malfunction', 'water sex', 'watercolour style', 'wax play',
  'Weekly Shounen Jump', 'whip', 'whipping', 'window fuck',
  'winter', 'wooden horse', 'working life', 'world domination',
  'World War II', 'wrestling', 'yaoi', 'Yokohama',
  'youji play', 'yuri', 'zero to hero', 'zombie',];

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/** "Episode 12" -> 12 */
function episodeNumber(text) {
  const match = /([0-9]+(?:\.[0-9]+)?)/.exec(String(text || ''));
  return match ? parseFloat(match[1]) : undefined;
}

/** The site writes "11th of April, 2024"; the ordinal has to come off first. */
function publishedAt(text) {
  const clean = String(text || '').trim().replace(/(\d+)(st|nd|rd|th)\b/i, '$1').replace(/'/g, '');
  return clean || undefined;
}

/** Kotlin's parseStatus(). */
function statusOf(text) {
  switch (String(text || '').trim().toLowerCase()) {
    case 'ongoing':
      return 'ongoing';
    case 'completed':
      return 'completed';
    default:
      return 'unknown';
  }
}

/**
 * Kotlin's fetchEpisodeList() walks the episode pager to the end, because a
 * long series lists only part of it on the first page.
 */
async function fetchEpisodes(doc) {
  const units = [];
  const seen = {};
  let page = doc;

  for (let guard = 0; guard < 30; guard++) {
    for (const link of page.select('ul.episode-loop > li > a')) {
      const id = pathOf(link);
      if (!id || seen[id]) continue;
      seen[id] = true;

      const numberEl = link.selectOne('div.episode-number') || link.selectOne('div.episode-slug');
      const labelEl = link.selectOne('div.episode-label') || link.selectOne('div.episode-title');
      const dateEl = link.selectOne('div.date');

      const numberText = numberEl ? numberEl.text : 'Episode';
      let title = numberText;
      if (labelEl && labelEl.text && labelEl.text.toLowerCase() !== 'no title') {
        title += ': ' + labelEl.text;
      }

      const unit = { id: id, title: title };
      const number = episodeNumber(numberText);
      if (number !== undefined) unit.number = number;
      if (dateEl) {
        const when = publishedAt(dateEl.text);
        if (when) unit.publishedAt = when;
      }
      units.push(unit);
    }

    const next = page.selectOne('ul.pagination li.page-item a[rel=next]');
    const nextUrl = next ? next.absUrl('href') : null;
    if (!nextUrl) break;
    page = (await http.get(nextUrl, { headers: siteHeaders })).document();
  }

  // Hoshi wants the first episode first.
  units.sort(function (a, b) {
    const left = typeof a.number === 'number' ? a.number : Infinity;
    const right = typeof b.number === 'number' ? b.number : Infinity;
    return left - right;
  });
  return units;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    // Kotlin: popular is "most viewed today", latest is "recently released".
    const doc = (await http.get(base + '/anime', {
      query: { s: listing === 'popular' ? 'vdy-d' : 'rel-d', page: String(page) },
      headers: siteHeaders,
    })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  filters: function () {
    return [
      { key: 'order', title: 'Order by', kind: 'one', options: ORDERS },
      { key: 'direction', title: 'Direction', kind: 'one', options: DIRECTIONS },
      { key: 'tag', title: 'Tags', kind: 'many', options: TAGS, exclude: true },
    ];
  },

  search: async function ({ query, page, filters }) {
    const chosen = filters || {};
    // Kotlin builds one search string: the words, then genre:x for each tag
    // asked for and -genre:x for each one ruled out.
    const parts = [];
    const text = (query || '').trim();
    if (text) parts.push(text);
    for (const tag of chosen.tag || []) {
      const value = String(tag);
      if (value.indexOf('not:') === 0) parts.push('-genre:' + value.slice(4));
      else parts.push('genre:' + value);
    }

    const order = (chosen.order || ['az-'])[0];
    const direction = (chosen.direction || ['d'])[0];

    const doc = (await http.get(base + '/anime', {
      query: { page: String(page), s: order + direction, q: parts.join(' ') },
      headers: siteHeaders,
    })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  details: async function ({ id }) {
    // "?s=srt-d" asks for the episodes in order, as Kotlin's ids do.
    const doc = (await http.get(base + id, {
      query: { s: 'srt-d' },
      headers: siteHeaders,
    })).document();

    const titleEl = doc.selectOne('li.breadcrumb-item.active');
    const coverEl = doc.selectOne('img.cover-image.img-thumbnail');
    const descEl = doc.selectOne('div.card-body');

    const genres = [];
    for (const el of doc.select('li.genre span.value, div.genre-tree ul > li > a')) {
      const name = el.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    const authors = doc.select('li.production span.value').map(function (el) {
      return el.text;
    }).filter(Boolean);

    const statusEl = doc.selectOne('li.status span.value');

    return {
      id: id,
      type: 'anime',
      title: titleEl ? titleEl.text : id,
      cover: coverEl ? coverEl.absUrl('src') : undefined,
      description: descEl && descEl.text ? descEl.text : undefined,
      author: authors.length ? authors.join(', ') : undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(statusEl ? statusEl.text : ''),
      webUrl: base + id,
      units: await fetchEpisodes(doc),
    };
  },

  /**
   * Kotlin's fetchHosterList(): the episode page holds an iframe, and the frame
   * holds one <source> per quality, pointing at the video itself.
   */
  streams: async function ({ id }) {
    const episodeUrl = base + id;
    const doc = (await http.get(episodeUrl, { headers: siteHeaders })).document();
    const frame = doc.selectOne('iframe');
    if (!frame) throw new Error('This episode has no player.');

    const frameUrl = frame.absUrl('src');
    if (!frameUrl) throw new Error('This episode has no player.');

    // The frame checks that the request came from the episode it belongs to.
    const frameHeaders = { Referer: episodeUrl };
    const inner = (await http.get(frameUrl, { headers: frameHeaders })).document();

    const streams = [];
    for (const source of inner.select('source')) {
      const url = source.absUrl('src') || source.attr('src');
      if (!url) continue;
      const label = source.attr('title') || 'Video';
      const stream = { url: url, label: label, headers: frameHeaders };
      const height = /(\d{3,4})p/.exec(label);
      if (height) stream.height = parseInt(height[1], 10);
      streams.push(stream);
    }
    if (!streams.length) throw new Error('Could not find a video for this episode.');

    // Best first.
    streams.sort(function (a, b) {
      return (b.height || 0) - (a.height || 0);
    });
    return streams;
  },

  locate: function ({ url }) {
    const match = /^https?:\/\/(?:www\.)?haho\.moe(\/anime\/[^/?#]+)/.exec(url || '');
    return match ? { id: match[1], type: 'anime' } : null;
  },
});

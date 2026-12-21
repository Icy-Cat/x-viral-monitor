import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'content.js'), 'utf8');
const start = source.indexOf('function extractTweetData(');
const end = source.indexOf('\n}\n\n// Draft.js', start) + 2;
const extractTweetData = Function(
  'buildArticleMarkdown',
  `return (${source.slice(start, end)})`,
)(() => '');

const scanStart = source.indexOf('function scanForTweets(');
const scanEnd = source.indexOf('\nfunction extractTweetData(', scanStart);
const scanForTweetsSource = source.slice(scanStart, scanEnd);

const findArticleStart = source.indexOf('function findArticleByTweetId(');
const findArticleEnd = source.indexOf('\nfunction updateLinkGeometry(', findArticleStart);
const findArticleByTweetIdSource = source.slice(findArticleStart, findArticleEnd);

const getTweetIdStart = source.indexOf('function getTweetIdFromArticle(');
const getTweetIdEnd = source.indexOf('\n// Periodic re-render', getTweetIdStart);
const getTweetIdFromArticleSource = source.slice(getTweetIdStart, getTweetIdEnd);

const renderBadgesStart = source.indexOf('function renderBadges(');
const renderBadgesEnd = source.indexOf('\nfunction renderBookmarkTimelineBadges(', renderBadgesStart);
const renderBadgesSource = source.slice(renderBadgesStart, renderBadgesEnd);

const getTweetTextStart = source.indexOf('function getTweetTextFromArticle(');
const getTweetTextEnd = source.indexOf('\nfunction getStatusIdFromLocation(', getTweetTextStart);
const getTweetTextFromArticleSource = source.slice(getTweetTextStart, getTweetTextEnd);

it('uses the outer post metrics when a repost contains retweeted_status_result', () => {
  // Given
  const original = {
    legacy: {
      id_str: '111',
      full_text: 'original post',
      created_at: 'Tue Jul 21 00:00:00 +0000 2026',
    },
    views: { state: 'EnabledWithCount', count: '9000' },
  };
  const repost = {
    legacy: {
      id_str: '2079393275182772690',
      full_text: 'repost',
      created_at: 'Tue Jul 21 01:00:00 +0000 2026',
      retweeted_status_result: { result: original },
    },
    views: { state: 'EnabledWithCount', count: '120' },
  };

  // When
  const data = extractTweetData(repost);

  // Then
  expect(data).toMatchObject({
    id: '2079393275182772690',
    views: 120,
    createdAt: 'Tue Jul 21 01:00:00 +0000 2026',
  });
});

it('uses cached X Article markdown instead of its permalink as AI prompt text', () => {
  const tweetDataStore = new Map([['2080877134319624492', {
    articleMd: '# A real article title\n\nThe article body contains the argument AI should discuss.',
  }]]);
  const article = {};
  const getTweetTextFromArticle = Function(
    'tweetDataStore',
    'getStatusIdFromLocation',
    'getTweetIdFromArticle',
    'getTweetPermalinkFromArticle',
    `${getTweetTextFromArticleSource}; return getTweetTextFromArticle;`,
  )(
    tweetDataStore,
    () => '2080877134319624492',
    () => '2080877134319624492',
    () => 'https://x.com/AI_Jasonyu/status/2080877134319624492',
  );

  expect(getTweetTextFromArticle(article)).toContain('The article body contains the argument AI should discuss.');
  expect(getTweetTextFromArticle(article)).not.toBe('https://x.com/AI_Jasonyu/status/2080877134319624492');
});

it('collects an embedded tweet from a TweetResultByRestId response', () => {
  // Given
  const { scanForTweets, tweetDataStore } = Function(
    'buildArticleMarkdown',
    `
      const tweetDataStore = new Map();
      function renderBadges() {}
      ${scanForTweetsSource}
      ${source.slice(start, end)}
      return { scanForTweets, tweetDataStore };
    `,
  )(() => '');
  const embedded = {
    legacy: {
      id_str: '2032858943874281782',
      full_text: 'embedded tweet',
      created_at: 'Sat Mar 14 16:38:35 +0000 2026',
    },
    views: { state: 'EnabledWithCount', count: '556065' },
  };
  const response = {
    data: {
      tweetResult: { result: embedded },
    },
  };

  // When
  scanForTweets(response);

  // Then
  expect(tweetDataStore.get('2032858943874281782')).toMatchObject({
    views: 556065,
    createdAt: 'Sat Mar 14 16:38:35 +0000 2026',
  });
});

it('mounts a badge in an embedded tweet header that has no caret button', () => {
  // Given
  let insertedBadge = null;
  const article = {
    hasAttribute: () => false,
    setAttribute() {},
    querySelector: (selector) => selector === '[data-testid="caret"]' ? null : null,
    querySelectorAll: (selector) => selector === '[data-testid="User-Name"]' ? [userName] : [],
  };
  const emptyHeaderSlot = {};
  const headerRow = {
    children: [{}, emptyHeaderSlot],
    lastElementChild: emptyHeaderSlot,
    parentElement: article,
    contains: (node) => node === userName,
    querySelector: (selector) => selector === '[data-testid="User-Name"]' ? userName : null,
    insertBefore: (badge) => { insertedBadge = badge; },
  };
  const userName = {
    parentElement: headerRow,
    closest: () => article,
  };
  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const tweetDataStore = new Map([['2032858943874281782', {
    views: 556065,
    likes: 1,
    retweets: 2,
    replies: 3,
    bookmarks: 4,
    createdAt: 'Sat Mar 14 16:38:35 +0000 2026',
  }]]);
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2032858943874281782';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = () => ({ velocity: 556, score: 10 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: node === headerRow ? 'flex' : 'block',
    flexDirection: node === headerRow ? 'row' : 'column',
  }));

  // When
  renderBadges();

  // Then
  expect(insertedBadge?.dataset).toMatchObject({ velocity: '556' });
});

it('reads scoreable metrics from an embedded tweet article element', () => {
  // Given
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  expect(domDataStart).toBeGreaterThan(-1);
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const outerArticle = {};
  const article = {
    parentElement: { closest: () => outerArticle },
    querySelectorAll(selector) {
      const bySelector = {
        'time[datetime]': [time],
        'a[href*="/status/2032858943874281782/analytics"]': [analytics],
        'button[data-testid="reply"]': [reply],
        'button[data-testid="retweet"]': [retweet],
        'button[data-testid="like"], button[data-testid="unlike"]': [like],
        '[role="group"]': [group],
        '[data-testid="tweetText"]': [tweetText],
        'a[href*="/status/2032858943874281782"]': [statusLink, analytics],
      };
      return bySelector[selector] || [];
    },
  };
  const own = (attributes = {}) => ({
    closest: () => article,
    getAttribute: (name) => attributes[name] ?? null,
    textContent: attributes.textContent || '',
  });
  const time = own({ datetime: '2026-03-14T16:38:35.000Z' });
  const analytics = own({ 'aria-label': '556074 次查看。查看帖子分析' });
  const reply = own({ 'aria-label': '215 回复。回复' });
  const retweet = own({ 'aria-label': '626 次转帖。转帖' });
  const like = own({ 'aria-label': '2,667 喜欢次数。喜欢' });
  const group = own({ 'aria-label': '215 回复、626 次转帖、2667 喜欢、4799 书签、556074 次观看' });
  const tweetText = own({ textContent: 'embedded tweet' });
  const statusLink = own({ href: '/yan5xu/status/2032858943874281782' });
  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  // When
  const data = getTweetDataForArticle(article, '2032858943874281782');

  // Then
  expect(data).toMatchObject({
    id: '2032858943874281782',
    screenName: 'yan5xu',
    views: 556074,
    likes: 2667,
    retweets: 626,
    replies: 215,
    bookmarks: 4799,
    createdAt: '2026-03-14T16:38:35.000Z',
    text: 'embedded tweet',
  });
  expect(tweetDataStore.get('2032858943874281782')).toBe(data);
});

it('finds the nested tweet article instead of its outer article container', () => {
  // Given
  const tweetDataStore = new Map([['2032858943874281782', {}]]);
  const outerArticle = {};
  const nestedArticle = {};
  const outerLink = {
    getAttribute: () => '/icycat/status/2033096808076030044',
    closest: () => outerArticle,
  };
  const nestedLink = {
    getAttribute: () => '/yan5xu/status/2032858943874281782',
    closest: () => nestedArticle,
  };
  outerArticle.querySelectorAll = () => [outerLink, nestedLink];
  outerArticle.querySelector = () => outerLink;
  nestedArticle.querySelectorAll = () => [nestedLink];
  nestedArticle.querySelector = () => nestedLink;
  const document = {
    querySelectorAll: () => [outerArticle, nestedArticle],
  };
  const findArticleByTweetId = Function(
    'tweetDataStore',
    'document',
    'isLeaderboardArticleHidden',
    `
      ${findArticleByTweetIdSource}
      ${getTweetIdFromArticleSource}
      return findArticleByTweetId;
    `,
  )(tweetDataStore, document, () => false);

  // When
  const article = findArticleByTweetId('2032858943874281782');

  // Then
  expect(article).toBe(nestedArticle);
});

it('prefers the outer tweet analytics link over a quoted tweet status link', () => {
  // Given
  const tweetDataStore = new Map([
    ['2081751375822856669', {}],
    ['2080000000000000000', {}],
  ]);
  const article = {};
  const quotedStatusLink = {
    getAttribute: () => '/quoted/status/2080000000000000000',
    closest: () => article,
  };
  const outerAnalyticsLink = {
    getAttribute: () => '/ai_xiaomu/status/2081751375822856669/analytics',
    closest: () => article,
  };
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"][href*="/analytics"]') return [outerAnalyticsLink];
    if (selector === 'a[href*="/status/"]') return [quotedStatusLink, outerAnalyticsLink];
    return [];
  };
  const getTweetIdFromArticle = Function(
    'tweetDataStore',
    `${getTweetIdFromArticleSource}; return getTweetIdFromArticle;`,
  )(tweetDataStore);

  // When
  const tweetId = getTweetIdFromArticle(article);

  // Then
  expect(tweetId).toBe('2081751375822856669');
});

it('replaces a stale velocity badge when a reused article now resolves to another tweet id', () => {
  // Given
  const staleBadge = { removeCalled: false, remove() { this.removeCalled = true; } };
  const insertedBadges = [];
  const article = {
    attributes: new Map([
      ['data-xvm-scored', '1'],
      ['data-xvm-scored-id', '2080000000000000000'],
    ]),
    hasAttribute(name) { return this.attributes.has(name); },
    getAttribute(name) { return this.attributes.get(name) || null; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); },
    querySelector: (selector) => selector === '[data-testid="caret"]' ? null : null,
    querySelectorAll(selector) {
      if (selector === ':scope .xvm-badge') return [staleBadge];
      if (selector === '[data-testid="User-Name"]') return [userName];
      return [];
    },
  };
  const emptyHeaderSlot = {};
  const headerRow = {
    children: [{}, emptyHeaderSlot],
    lastElementChild: emptyHeaderSlot,
    parentElement: article,
    contains: (node) => node === userName,
    insertBefore: (badge) => { insertedBadges.push(badge); },
  };
  const userName = {
    parentElement: headerRow,
    closest: () => article,
  };
  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const tweetDataStore = new Map([['2081751375822856669', {
    views: 1200,
    likes: 1,
    retweets: 2,
    replies: 3,
    bookmarks: 4,
    createdAt: 'Mon Jul 27 00:00:00 +0000 2026',
  }]]);
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2081751375822856669';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = () => ({ velocity: 12, score: 10 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: node === headerRow ? 'flex' : 'block',
    flexDirection: node === headerRow ? 'row' : 'column',
  }));

  // When
  renderBadges();

  // Then
  expect(staleBadge.removeCalled).toBe(true);
  expect(article.getAttribute('data-xvm-scored-id')).toBe('2081751375822856669');
  expect(insertedBadges).toHaveLength(1);
});

it('extracts metrics and snowflake timestamp from new X article DOM without data-testid or time tag', () => {
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    parentElement: { closest: () => null },
    querySelectorAll(selector) {
      const bySelector = {
        'a[href*="/status/2130918866859782230/analytics"]': [analytics],
        '[data-engagement-action="reply"] button': [reply],
        '[data-engagement-action="retweet"] button': [retweet],
        '[data-engagement-action="like"] button': [like],
        '[role="group"]': [group],
        'div[dir="auto"][lang]': [tweetText],
        'a[href*="/status/2130918866859782230"]': [statusLink, analytics],
      };
      return bySelector[selector] || [];
    },
  };
  const own = (attributes = {}) => ({
    closest: () => article,
    getAttribute: (name) => attributes[name] ?? null,
    textContent: attributes.textContent || '',
  });
  const analytics = own({
    href: 'https://x.com/AdrianPunk115/status/2130918866859782230/analytics',
    'aria-label': '987 次观看. 查看帖子分析',
  });
  const reply = own({ 'aria-label': '2 条回复。回复' });
  const retweet = own({ 'aria-label': '0 次转帖。转帖' });
  const like = own({ 'aria-label': '4 次点赞。点赞' });
  const group = own({ 'aria-label': '2 回复、4 点赞、7 书签、987 次观看' });
  const tweetText = own({ textContent: 'new x layout tweet' });
  const statusLink = own({ href: 'https://x.com/AdrianPunk115/status/2130918866859782230' });

  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  const data = getTweetDataForArticle(article, '2130918866859782230');

  expect(data).toMatchObject({
    id: '2130918866859782230',
    screenName: 'AdrianPunk115',
    views: 987,
    likes: 4,
    retweets: 0,
    replies: 2,
    bookmarks: 7,
    createdAt: '2026-12-10T06:53:43.074Z',
    text: 'new x layout tweet',
  });
  expect(tweetDataStore.get('2130918866859782230')).toBe(data);
});

it('keeps returning null for uncached legacy top-level tweets', () => {
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const legacyArticle = {
    getAttribute: (name) => (name === 'data-testid' ? 'tweet' : null),
    parentElement: { closest: () => null },
    querySelectorAll: () => [],
  };
  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  expect(getTweetDataForArticle(legacyArticle, '2130918866859782230')).toBeNull();
});

it('mounts a velocity badge into the new X article headerRow using .x-middot-group and xds-menu-trigger', () => {
  let insertedBadge = null;
  let insertedBefore = null;
  const actionsSlot = {};
  const headerRow = {
    children: [{}, actionsSlot],
    lastElementChild: actionsSlot,
    parentElement: null,
    contains: (node) => node === middotGroup || node === headerMenuBtn,
    insertBefore: (badge, ref) => {
      insertedBadge = badge;
      insertedBefore = ref;
    },
  };
  const middotGroup = {
    parentElement: headerRow,
    closest: () => article,
  };
  const headerMenuBtn = {
    parentElement: actionsSlot,
    closest: (selector) => (selector === '[role="group"]' ? null : article),
  };
  const actionBarMenuBtn = {
    parentElement: {},
    closest: (selector) => (selector === '[role="group"]' ? {} : article),
  };
  actionsSlot.parentElement = headerRow;
  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    hasAttribute: () => false,
    setAttribute() {},
    querySelector: (selector) => (selector.includes('.x-middot-group') ? middotGroup : null),
    querySelectorAll(selector) {
      if (selector === '.x-middot-group') return [middotGroup];
      if (selector === 'button[data-slot="xds-menu-trigger"]') return [headerMenuBtn, actionBarMenuBtn];
      return [];
    },
  };
  headerRow.parentElement = article;
  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const tweetDataStore = new Map([['2128805551626981833', {
    views: 213945,
    likes: 863,
    retweets: 182,
    replies: 78,
    bookmarks: 2016,
    createdAt: '2026-12-04T10:56:09.459Z',
  }]]);
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2128805551626981833';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = () => ({ velocity: 1496, score: 68 });
      const formatVelocity = (v) => v + '';
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: node === headerRow ? 'flex' : 'block',
    flexDirection: node === headerRow ? 'row' : 'column',
  }));

  renderBadges();

  expect(insertedBadge?.dataset).toMatchObject({ velocity: '1496' });
  expect(insertedBefore).toBe(actionsSlot);
});

it('prefers the new X header status link over body status links when analytics link is absent', () => {
  const tweetDataStore = new Map([
    ['2060731853171224908', {}],
  ]);
  const article = {};
  const headerStatusLink = {
    getAttribute: () => 'https://x.com/icycat/status/2061474874049306666',
    closest: () => article,
  };
  const bodyStatusLink = {
    getAttribute: () => 'https://x.com/lngkximo/status/2060731853171224908',
    closest: () => article,
  };
  article.querySelectorAll = (selector) => {
    if (selector === '[data-testid="User-Name"] a[href*="/status/"], .x-middot-group a[href*="/status/"]') return [headerStatusLink];
    if (selector === 'a[href*="/status/"]') return [headerStatusLink, bodyStatusLink];
    return [];
  };
  const getTweetIdFromArticle = Function(
    'tweetDataStore',
    `${getTweetIdFromArticleSource}; return getTweetIdFromArticle;`,
  )(tweetDataStore);

  expect(getTweetIdFromArticle(article)).toBe('2061474874049306666');
});

it('extracts both outer tweet and quoted_status_result independently without mixing metrics', () => {
  const { scanForTweets, tweetDataStore } = Function(
    'buildArticleMarkdown',
    `
      const tweetDataStore = new Map();
      function renderBadges() {}
      ${scanForTweetsSource}
      ${source.slice(start, end)}
      return { scanForTweets, tweetDataStore };
    `,
  )(() => '');

  const response = {
    tweet_results: {
      result: {
        legacy: {
          id_str: '2130964692969668808',
          full_text: 'outer quote comment',
          created_at: 'Thu Dec 10 09:55:48 +0000 2026',
        },
        views: { state: 'EnabledWithCount', count: '27' },
        quoted_status_result: {
          result: {
            legacy: {
              id_str: '2061474874049306666',
              full_text: 'inner quoted post',
              created_at: 'Mon Jun 01 15:48:04 +0000 2026',
            },
            views: { state: 'EnabledWithCount', count: '540000' },
          },
        },
      },
    },
  };

  scanForTweets(response);

  expect(tweetDataStore.get('2130964692969668808')).toMatchObject({
    id: '2130964692969668808',
    views: 27,
    createdAt: 'Thu Dec 10 09:55:48 +0000 2026',
  });
  expect(tweetDataStore.get('2061474874049306666')).toMatchObject({
    id: '2061474874049306666',
    views: 540000,
    createdAt: 'Mon Jun 01 15:48:04 +0000 2026',
  });
});

it('ignores mismatched nested time tags and falls back to snowflake timestamp for the target tweetId', () => {
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    parentElement: { closest: () => null },
    querySelectorAll(selector) {
      const bySelector = {
        'time[datetime]': [mismatchedTime],
        'a[href*="/status/2130964692969668808/analytics"]': [analytics],
        'a[href*="/status/2130964692969668808"]': [analytics],
      };
      return bySelector[selector] || [];
    },
  };
  const mismatchedTime = {
    closest: (sel) => (sel === 'a[href*="/status/"]'
      ? { getAttribute: () => '/icycat/status/2061474874049306666' }
      : article),
    getAttribute: (name) => (name === 'datetime' ? '2026-06-01T15:48:04.000Z' : null),
  };
  const analytics = {
    closest: () => article,
    getAttribute: (name) => ({
      href: 'https://x.com/AdrianPunk115/status/2130964692969668808/analytics',
      'aria-label': '27 次观看. 查看帖子分析',
    }[name] ?? null),
  };

  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  const data = getTweetDataForArticle(article, '2130964692969668808');
  expect(data).toMatchObject({
    id: '2130964692969668808',
    views: 27,
    createdAt: '2026-12-10T09:55:48.870Z',
  });
});

it('does not remove a nested article badge when the outer article is reused for a new tweet id', () => {
  const outerBadge = {
    removed: false,
    closest: () => outerArticle,
    remove() { this.removed = true; },
  };
  const nestedArticle = {};
  const innerBadge = {
    removed: false,
    closest: () => nestedArticle,
    remove() { this.removed = true; },
  };
  const emptySlot = {};
  const headerRow = {
    children: [{}, emptySlot],
    lastElementChild: emptySlot,
    contains: (node) => node === userName,
    insertBefore() {},
  };
  const userName = {
    parentElement: headerRow,
    closest: () => outerArticle,
  };
  const outerArticle = {
    attributes: new Map([
      ['data-xvm-scored', '1'],
      ['data-xvm-scored-id', '2080000000000000000'],
    ]),
    hasAttribute(name) { return this.attributes.has(name); },
    getAttribute(name) { return this.attributes.get(name) || null; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); },
    querySelectorAll(selector) {
      if (selector === ':scope .xvm-badge') return [outerBadge, innerBadge];
      if (selector === '[data-testid="User-Name"]') return [userName];
      return [];
    },
  };
  headerRow.parentElement = outerArticle;
  const document = {
    querySelectorAll: () => [outerArticle],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const tweetDataStore = new Map([['2130964692969668808', {
    views: 100,
    likes: 1,
    retweets: 0,
    replies: 0,
    bookmarks: 0,
    createdAt: 'Thu Dec 10 09:55:48 +0000 2026',
  }]]);
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2130964692969668808';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = () => ({ velocity: 100, score: 10 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: node === headerRow ? 'flex' : 'block',
    flexDirection: node === headerRow ? 'row' : 'column',
  }));

  renderBadges();

  expect(outerBadge.removed).toBe(true);
  expect(innerBadge.removed).toBe(false);
});

it('extracts permalink from absolute new X status URLs while ignoring nested article links', () => {
  const permalinkStart = source.indexOf('function getTweetPermalinkFromArticle(');
  const permalinkEnd = source.indexOf('\nfunction leaderboardCellForArticle(', permalinkStart);
  const getTweetPermalinkFromArticle = Function(
    `${source.slice(permalinkStart, permalinkEnd)}; return getTweetPermalinkFromArticle;`,
  )();

  const outerArticle = {};
  const nestedArticle = {};
  const nestedLink = {
    getAttribute: () => 'https://x.com/icycat/status/2061474874049306666',
    closest: () => nestedArticle,
  };
  const outerLink = {
    getAttribute: () => 'https://x.com/AdrianPunk115/status/2128805551626981833',
    closest: () => outerArticle,
  };
  outerArticle.querySelectorAll = () => [nestedLink, outerLink];

  expect(getTweetPermalinkFromArticle(outerArticle, '2128805551626981833'))
    .toBe('https://x.com/AdrianPunk115/status/2128805551626981833');
});

it('captures share context and builds markdown from new X article DOM without data-testid', () => {
  const shareStart = source.indexOf('function captureShareContextFromEvent(');
  const shareEnd = source.indexOf('\ndocument.addEventListener(\'pointerdown\', captureShareContextFromEvent', shareStart);
  const buildMdStart = source.indexOf('function buildTweetMarkdown(');
  const buildMdEnd = source.indexOf('\nfunction findVisibleCommentArticles(', buildMdStart);

  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    querySelectorAll(selector) {
      if (selector === 'div[dir="auto"][lang]') {
        return [{ textContent: '新版 X 正文内容', closest: () => article }];
      }
      return [];
    },
  };
  const shareBtn = {
    closest: (sel) => (sel.includes('article') ? article : shareBtn),
  };
  const { runCapture, buildTweetMarkdown, getLastShareContext } = Function(
    'tweetDataStore',
    'getTweetDataForArticle',
    'getAuthorInfo',
    'formatLocalDateTime',
    'i18n',
    'createShareContextFromArticle',
    `
      let lastShareContext = null;
      ${source.slice(shareStart, shareEnd)}
      ${source.slice(buildMdStart, buildMdEnd)}
      return {
        runCapture: captureShareContextFromEvent,
        buildTweetMarkdown,
        getLastShareContext: () => lastShareContext,
      };
    `,
  )(
    new Map(),
    () => ({ createdAt: '2026-12-04T10:56:09.459Z', text: '' }),
    () => ({ displayName: 'Adrian Punk', handle: '@AdrianPunk115' }),
    () => '2026-12-04 18:56',
    (k) => k,
    (art) => ({
      article: art,
      tweetId: '2128805551626981833',
      permalink: 'https://x.com/AdrianPunk115/status/2128805551626981833',
    }),
  );

  runCapture({ target: { closest: () => shareBtn } });
  const ctx = getLastShareContext();
  expect(ctx?.article).toBe(article);

  const md = buildTweetMarkdown(ctx);
  expect(md).toContain('新版 X 正文内容');
  expect(md).toContain('[Adrian Punk (@AdrianPunk115)](https://x.com/AdrianPunk115/status/2128805551626981833)');
  expect(md).toContain('2026-12-04 18:56');
});

it('mounts a velocity badge on a legacy quoted tweet card (div[role="link"]) using quotedTweetId', () => {
  const outerBadges = [];
  const quoteBadges = [];
  const outerEmptySlot = {};
  const outerHeaderRow = {
    children: [{}, outerEmptySlot],
    lastElementChild: outerEmptySlot,
    contains: (n) => n === outerUserName,
    insertBefore: (badge) => { outerBadges.push(badge); },
  };
  const outerUserName = {
    parentElement: outerHeaderRow,
    closest: () => article,
  };
  const quoteHeaderRow = {
    children: [{}, {}],
    contains: (n) => n === quoteUserName,
    appendChild: (badge) => { quoteBadges.push(badge); },
  };
  const quoteUserNameWrap = { parentElement: quoteHeaderRow };
  const quoteUserName = { parentElement: quoteUserNameWrap };
  const quoteCardAttrs = new Map();
  const quoteCard = {
    hasAttribute: (k) => quoteCardAttrs.has(k),
    getAttribute: (k) => quoteCardAttrs.get(k) || null,
    setAttribute: (k, v) => quoteCardAttrs.set(k, v),
    closest: () => article,
    querySelector: (sel) => (sel === '[data-testid="User-Name"]' ? quoteUserName : null),
    querySelectorAll: () => [],
  };
  quoteHeaderRow.parentElement = quoteCard;

  const articleAttrs = new Map();
  const article = {
    hasAttribute: (k) => articleAttrs.has(k),
    getAttribute: (k) => articleAttrs.get(k) || null,
    setAttribute: (k, v) => articleAttrs.set(k, v),
    removeAttribute: (k) => articleAttrs.delete(k),
    querySelectorAll(sel) {
      if (sel === '[data-testid="User-Name"]') return [outerUserName];
      if (sel === 'div[role="link"]') return [quoteCard];
      return [];
    },
  };
  outerHeaderRow.parentElement = article;

  const tweetDataStore = new Map([
    ['2131169627132805389', {
      id: '2131169627132805389',
      quotedTweetId: '2131000000000000001',
      views: 877,
      likes: 17,
      retweets: 0,
      replies: 4,
      bookmarks: 0,
      createdAt: '2026-12-11T05:00:00.000Z',
    }],
    ['2131000000000000001', {
      id: '2131000000000000001',
      views: 5400,
      likes: 48,
      retweets: 3,
      replies: 10,
      bookmarks: 29,
      createdAt: '2026-12-11T04:00:00.000Z',
    }],
  ]);

  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };

  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2131169627132805389';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = (d) => ({ velocity: d.views === 5400 ? 675 : 124, score: 20 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: (node === outerHeaderRow || node === quoteHeaderRow) ? 'flex' : 'block',
    flexDirection: (node === outerHeaderRow || node === quoteHeaderRow) ? 'row' : 'column',
  }));

  renderBadges();

  expect(outerBadges).toHaveLength(1);
  expect(outerBadges[0].dataset.velocity).toBe('124');
  expect(quoteBadges).toHaveLength(1);
  expect(quoteBadges[0].dataset.velocity).toBe('675');
  expect(quoteCard.getAttribute('data-xvm-scored-id')).toBe('2131000000000000001');
});

it('reads views from role=group or analytics text and mounts badge via [data-anchor-to-hovered-child] on new X detail page', () => {
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    hasAttribute: () => false,
    setAttribute() {},
    parentElement: { closest: () => null },
    querySelector: (sel) => (sel.includes('a[href*="/status/"]') ? analytics : null),
    querySelectorAll(selector) {
      const bySelector = {
        'a[href*="/status/2133032142255063474/analytics"]': [analytics],
        'a[href*="/status/2133032142255063474"]': [analytics],
        '[role="group"]': [group],
        '[data-engagement-action="reply"] button': [reply],
        '[data-anchor-to-hovered-child]': [authorAnchor],
      };
      return bySelector[selector] || [];
    },
  };
  const analytics = {
    closest: () => article,
    getAttribute: (name) => (name === 'href' ? 'https://x.com/0xlangeai/status/2133032142255063474/analytics' : null),
    textContent: '88浏览',
  };
  const group = {
    closest: () => article,
    getAttribute: (name) => (name === 'aria-label' ? '4 条回复、88 次观看' : null),
  };
  const reply = {
    closest: () => article,
    getAttribute: (name) => (name === 'aria-label' ? '4 条回复。回复' : null),
  };
  const inserted = [];
  const rightActions = {};
  const headerRow = {
    children: [{}, rightActions],
    lastElementChild: rightActions,
    parentElement: article,
    contains: (node) => node === authorAnchor,
    insertBefore: (badge) => { inserted.push(badge); },
  };
  const authorAnchor = {
    parentElement: headerRow,
    closest: () => article,
  };

  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  const data = getTweetDataForArticle(article, '2133032142255063474');
  expect(data).toMatchObject({
    id: '2133032142255063474',
    screenName: '0xlangeai',
    views: 88,
    replies: 4,
  });

  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2133032142255063474';
      const getTweetDataForArticle = (_article, id) => tweetDataStore.get(id);
      const computeScore = () => ({ velocity: 88, score: 15 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, tweetDataStore, (node) => ({
    display: node === headerRow ? 'flex' : 'block',
    flexDirection: node === headerRow ? 'row' : 'column',
  }));

  renderBadges();
  expect(inserted).toHaveLength(1);
  expect(inserted[0].dataset.velocity).toBe('88');
});

it('matches new x-web /graphql endpoints without trailing slash and parses Relay tweet schema without legacy', () => {
  const graphqlReMatch = source.match(/const GRAPHQL_RE = (\/[^;]+;)/);
  expect(graphqlReMatch).not.toBeNull();
  const GRAPHQL_RE = Function(`return ${graphqlReMatch[1]}`)();

  expect(GRAPHQL_RE.test('https://x.com/graphql')).toBe(true);
  expect(GRAPHQL_RE.test('https://x.com/graphql?op=HomeTimeline')).toBe(true);
  expect(GRAPHQL_RE.test('https://x.com/i/api/graphql')).toBe(true);
  expect(GRAPHQL_RE.test('https://x.com/i/api/graphql/abc123/HomeTimeline')).toBe(true);

  const relayTweet = {
    rest_id: '2133025485601026403',
    core: { user_results: { result: { core: { screen_name: 'relay_author' } } } },
    details: {
      full_text: 'New x-web Relay home timeline tweet',
      created_at_ms: 1797390000000,
    },
    counts: {
      favorite_count: 14,
      retweet_count: 3,
      reply_count: 5,
      bookmark_count: 2,
    },
    views: { count: '4200' },
    quoted_tweet_results: {
      result: {
        rest_id: '2133000000000000001',
        core: { user_results: { result: { core: { screen_name: 'quoted_author' } } } },
        details: {
          full_text: 'Quoted relay tweet',
          created_at_ms: 1797386400000,
        },
        counts: { favorite_count: 9 },
        views: { count: '1800' },
      },
    },
  };

  const parsed = extractTweetData(relayTweet);
  expect(parsed).toMatchObject({
    id: '2133025485601026403',
    screenName: 'relay_author',
    quotedTweetId: '2133000000000000001',
    views: 4200,
    likes: 14,
    retweets: 3,
    replies: 5,
    bookmarks: 2,
    createdAt: new Date(1797390000000).toISOString(),
    text: 'New x-web Relay home timeline tweet',
  });

  const tweetDataStore = new Map();
  let renderCalls = 0;
  const scanForTweets = Function(
    'tweetDataStore',
    'extractTweetData',
    'renderBadges',
    `${scanForTweetsSource}; return scanForTweets;`,
  )(tweetDataStore, extractTweetData, () => { renderCalls += 1; });

  scanForTweets({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              __typename: 'TimelineAddEntries',
              entries: [
                {
                  entry_id: 'tweet-2133025485601026403',
                  content: { content: { tweet_results: { result: relayTweet } } },
                },
                {
                  entry_id: 'promoted-tweet-9999999999999999999',
                  content: {
                    content: {
                      tweet_results: {
                        result: {
                          rest_id: '9999999999999999999',
                          details: { full_text: 'ad', created_at_ms: 1797390000000 },
                          views: { count: '500000' },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  });

  expect(tweetDataStore.get('2133025485601026403')?.views).toBe(4200);
  expect(tweetDataStore.get('2133000000000000001')?.views).toBe(1800);
  expect(tweetDataStore.has('9999999999999999999')).toBe(false);
  expect(renderCalls).toBeGreaterThan(0);
});

it('extracts GraphQL payloads from x-web streaming SSR Result.Ok script chunks and recognizes direct Tweet nodes', () => {
  const ssrStart = source.indexOf('const SSR_RESULT_OK_RE =');
  const ssrEnd = source.indexOf('\n(function initXWebSsrHarvester()', ssrStart);
  const { extractSsrResultPayloads, isRelevantTweetJsonText } = Function(
    `${source.slice(ssrStart, ssrEnd)}; return { extractSsrResultPayloads, isRelevantTweetJsonText };`,
  )();

  const payload = {
    data: {
      tweet_results: {
        result: {
          rest_id: '2133025485601026403',
          details: { full_text: 'SSR first screen tweet', created_at_ms: 1797390000000 },
          views: { count: '3100' },
        },
      },
    },
  };
  const rawJson = JSON.stringify(payload);
  expect(isRelevantTweetJsonText(rawJson)).toBe(true);
  expect(isRelevantTweetJsonText('{"unrelated":"ok"}')).toBe(false);

  const encoded = JSON.stringify(rawJson);
  const scriptText = `$R[1]={kind:"Result.Ok",value:${encoded}};document.currentScript.remove();`;

  const { payloads, lastIndex } = extractSsrResultPayloads(scriptText, 0);
  expect(payloads).toHaveLength(1);
  expect(payloads[0].body).toEqual(payload);
  expect(payloads[0].raw).toBe(rawJson);
  expect(lastIndex).toBeGreaterThan(0);

  // Incremental re-scan from lastIndex does not duplicate already-parsed payloads.
  const second = extractSsrResultPayloads(scriptText, lastIndex);
  expect(second.payloads).toHaveLength(0);

  // Direct __typename === 'Tweet' with alternative views field and snowflake createdAt fallback.
  const tweetDataStore = new Map();
  const scanForTweets = Function(
    'tweetDataStore',
    'extractTweetData',
    'renderBadges',
    `${scanForTweetsSource}; return scanForTweets;`,
  )(tweetDataStore, extractTweetData, () => {});

  scanForTweets({
    normalized: {
      t1: {
        __typename: 'Tweet',
        rest_id: '2133025485601026403',
        ext_views: { count: '5600' },
        counts: { favorite_count: 12 },
      },
    },
  });
  const direct = tweetDataStore.get('2133025485601026403');
  expect(direct?.views).toBe(5600);
  expect(direct?.likes).toBe(12);
  expect(Date.parse(direct?.createdAt || '')).toBeGreaterThan(1700000000000);
});

it('restores view count after like slot on new X timeline and skips when native analytics link exists', () => {
  const vcStart = source.indexOf('function renderViewCounts(');
  const vcEnd = source.indexOf('\n// Shared fixed tooltip', vcStart);
  const renderViewCountsSource = source.slice(vcStart, vcEnd);

  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.attrs = {};
      this.dataset = {};
      this.children = [];
      this.parentElement = null;
      this.textContent = '';
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k === 'class' ? this.className : (this.attrs[k] ?? null); }
    removeAttribute(k) { delete this.attrs[k]; }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      child.parentElement = this;
      if (!ref) { this.children.push(child); return child; }
      const idx = this.children.indexOf(ref);
      if (idx < 0) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
    addEventListener() {}
    matches(sel) {
      if (sel === 'article[data-testid="tweet"], article') return this.tagName === 'ARTICLE';
      if (sel === '[role="group"]') return this.attrs.role === 'group';
      if (sel === '[data-engagement-action="like"]') return this.attrs['data-engagement-action'] === 'like';
      if (sel === '.xvm-view-count') return this.className.split(/\s+/).includes('xvm-view-count');
      if (sel === '.xvm-view-count-link') return this.className.split(/\s+/).includes('xvm-view-count-link');
      if (sel === '.xvm-view-count-text') return this.className.split(/\s+/).includes('xvm-view-count-text');
      if (sel === 'a[href*="/analytics"]:not(.xvm-view-count-link)') {
        return this.tagName === 'A'
          && String(this.attrs.href || '').includes('/analytics')
          && !this.className.split(/\s+/).includes('xvm-view-count-link');
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const article = new El('article');
  const group = article.appendChild(new El('div'));
  group.setAttribute('role', 'group');
  const likeSlot = group.appendChild(new El('div'));
  likeSlot.setAttribute('data-engagement-action', 'like');
  const rightGroup = group.appendChild(new El('div'));
  rightGroup.className = 'flex shrink-0 items-center';

  let currentId = '2133025485601026403';
  const tweetDataStore = new Map([
    ['2133025485601026403', { id: '2133025485601026403', screenName: 'alice', views: 4200 }],
    ['2133025485601026999', { id: '2133025485601026999', screenName: 'bob', views: 15000 }],
  ]);

  const doc = {
    querySelectorAll: () => [article],
    createElement: (tag) => new El(tag),
    createElementNS: (_ns, tag) => new El(tag),
  };

  let enabled = true;
  const runRender = Function(
    'document',
    'tweetDataStore',
    'getTweetIdFromArticle',
    'formatViews',
    'i18n',
    'isEnabled',
    `
      let showViewCount = true;
      ${renderViewCountsSource}
      return () => { showViewCount = isEnabled(); renderViewCounts(); };
    `,
  )(doc, tweetDataStore, () => currentId, (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n)), () => 'Views', () => enabled);

  runRender();
  expect(group.children).toHaveLength(3);
  const injected = group.children[1];
  expect(injected.matches('.xvm-view-count')).toBe(true);
  expect(injected.querySelector('.xvm-view-count-text').textContent).toBe('4.2K');
  expect(injected.querySelector('.xvm-view-count-link').tagName).toBe('SPAN');
  expect(injected.querySelector('.xvm-view-count-link').getAttribute('href')).toBeNull();
  expect(injected.querySelector('.xvm-view-count-link').getAttribute('title')).toBeNull();
  expect(injected.querySelector('.xvm-view-count-link').getAttribute('data-xvm-tip')).toBe('Views: 4,200');

  // Updates in place when article is recycled for another tweet.
  currentId = '2133025485601026999';
  runRender();
  expect(group.children).toHaveLength(3);
  expect(injected.querySelector('.xvm-view-count-text').textContent).toBe('15.0K');
  expect(injected.querySelector('.xvm-view-count-link').getAttribute('href')).toBeNull();

  // Removes injected counter when a native /analytics link is present (e.g. detail page).
  const nativeLink = group.appendChild(new El('a'));
  nativeLink.setAttribute('href', '/bob/status/2133025485601026999/analytics');
  runRender();
  expect(group.querySelector('.xvm-view-count')).toBeNull();

  // Does not inject when disabled.
  nativeLink.remove();
  enabled = false;
  runRender();
  expect(group.querySelector('.xvm-view-count')).toBeNull();
});

it('does not attribute quoted tweet id or metrics to an uncached focal detail tweet when /analytics is absent', () => {
  // Exact DOM shape captured on https://x.com/icycat/status/2135049504089080103
  // before the main tweet receives view counts (so X omits the /analytics link).
  const tweetDataStore = new Map([
    ['2135016476361080844', {
      id: '2135016476361080844',
      screenName: 'GCSA_COM',
      views: 901100,
      likes: 1200,
      retweets: 300,
      replies: 50,
      bookmarks: 800,
      createdAt: '2026-12-21T14:16:09.000Z',
    }],
  ]);

  const quoteCard = {
    tagName: 'DIV',
    getAttribute: (k) => (k === 'role' ? 'link' : null),
  };
  const article = {
    tagName: 'ARTICLE',
    getAttribute: (k) => (k === 'data-testid' ? 'tweet' : null),
    contains: (node) => node === quoteCard || node === mainTimeLink || node === quotePhotoLink || node === quoteTime || node === mainTime,
    hasAttribute: () => false,
    setAttribute() {},
    removeAttribute() {},
  };
  const quoteTime = {
    tagName: 'TIME',
    getAttribute: (k) => (k === 'datetime' ? '2026-12-21T14:16:09.000Z' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel.includes('div[role="link"]')) return quoteCard;
      if (sel === 'a[href*="/status/"]') return null;
      return null;
    },
  };
  const quotePhotoLink = {
    tagName: 'A',
    getAttribute: (k) => (k === 'href' ? '/GCSA_COM/status/2135016476361080844/photo/1' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel.includes('div[role="link"]')) return quoteCard;
      return null;
    },
  };
  const mainTimeLink = {
    tagName: 'A',
    getAttribute: (k) => (k === 'href' ? '/icycat/status/2135049504089080103' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel === 'a[href*="/status/"]') return mainTimeLink;
      return null;
    },
  };
  const mainTime = {
    tagName: 'TIME',
    getAttribute: (k) => (k === 'datetime' ? '2026-12-21T16:27:23.000Z' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel === 'a[href*="/status/"]') return mainTimeLink;
      return null;
    },
  };
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"][href*="/analytics"]') return [];
    if (selector === '[data-testid="User-Name"] a[href*="/status/"], .x-middot-group a[href*="/status/"]') return [];
    if (selector === 'time') return [quoteTime, mainTime];
    if (selector === 'a[href*="/status/"]') return [quotePhotoLink, mainTimeLink];
    return [];
  };

  const getTweetIdFromArticle = Function(
    'tweetDataStore',
    `${getTweetIdFromArticleSource}; return getTweetIdFromArticle;`,
  )(tweetDataStore);

  expect(getTweetIdFromArticle(article)).toBe('2135049504089080103');

  // Verify the same focal tweet DOM with no /analytics never steals quoted metrics
  // in content-filter, rate-filter, or bookmark-menu either.
  const cfSource = readFileSync(resolve(process.cwd(), 'src/premium/content-filter/filter.js'), 'utf8');
  const cfStart = cfSource.indexOf('  function getTweetIdFromArticle(art)');
  const cfEnd = cfSource.indexOf('\n  function pathStatusId(', cfStart);
  const cfGetId = Function(`${cfSource.slice(cfStart, cfEnd)}; return getTweetIdFromArticle;`)();
  expect(cfGetId(article)).toBe('2135049504089080103');

  const rfSource = readFileSync(resolve(process.cwd(), 'src/premium/rate-filter/filter.js'), 'utf8');
  const rfStart = rfSource.indexOf('  const _artMeta = new WeakMap();');
  const rfEnd = rfSource.indexOf('\n  function articleTweetId(', rfStart);
  article.closest = () => null;
  const rfMeta = Function(`${rfSource.slice(rfStart, rfEnd)}; return articleMeta;`)();
  expect(rfMeta(article).tid).toBe('2135049504089080103');

  const bmSource = readFileSync(resolve(process.cwd(), 'bookmark-menu.js'), 'utf8');
  const bmStart = bmSource.indexOf('  function getTweetIdFromButton(btn)');
  const bmEnd = bmSource.indexOf('\n  async function fetchFoldersDirect(', bmStart);
  const bmGetId = Function(`${bmSource.slice(bmStart, bmEnd)}; return getTweetIdFromButton;`)();
  const mockBtn = { closest: () => article };
  expect(bmGetId(mockBtn)).toBe('2135049504089080103');
});

it('never falls back to a cached quoted or body status link when the main tweet is uncached and has no time tag', () => {
  const tweetDataStore = new Map([
    ['2135016476361080844', { views: 901100 }],
    ['2135000000000000999', { views: 500000 }],
  ]);

  const quoteCard = { tagName: 'DIV' };
  const tweetText = { tagName: 'DIV' };
  const article = {
    tagName: 'ARTICLE',
    contains: (node) => node === quoteCard || node === tweetText,
  };
  const bodyStatusLink = {
    getAttribute: (k) => (k === 'href' ? 'https://x.com/other/status/2135000000000000999' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel.includes('[data-testid="tweetText"]')) return tweetText;
      return null;
    },
  };
  const quotePhotoLink = {
    getAttribute: (k) => (k === 'href' ? '/GCSA_COM/status/2135016476361080844/photo/1' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel.includes('div[role="link"]')) return quoteCard;
      return null;
    },
  };
  const mainPermalink = {
    getAttribute: (k) => (k === 'href' ? '/icycat/status/2135049504089080103' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      return null;
    },
  };

  const getTweetIdFromArticle = Function(
    'tweetDataStore',
    `${getTweetIdFromArticleSource}; return getTweetIdFromArticle;`,
  )(tweetDataStore);

  // Even when body link and quote photo link precede the main permalink in DOM order
  // and only the quoted/body tweets are in tweetDataStore, resolve the main permalink.
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"]') return [bodyStatusLink, quotePhotoLink, mainPermalink];
    return [];
  };
  expect(getTweetIdFromArticle(article)).toBe('2135049504089080103');

  // If the main tweet has no own status link at all, return null rather than stealing
  // a quoted or body tweet's id.
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"]') return [bodyStatusLink, quotePhotoLink];
    return [];
  };
  expect(getTweetIdFromArticle(article)).toBeNull();

  // Even without quote/body container markers, an uncached main permalink must not
  // be skipped in favor of a later cached status link.
  const plainOtherLink = {
    getAttribute: (k) => (k === 'href' ? 'https://x.com/other/status/2135000000000000999' : null),
    closest: (sel) => (sel === 'article[data-testid="tweet"], article' ? article : null),
  };
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"]') return [mainPermalink, plainOtherLink];
    return [];
  };
  expect(getTweetIdFromArticle(article)).toBe('2135049504089080103');

  // getTweetPermalinkFromArticle without an explicit tweetId must also skip quote links.
  const permalinkStart = source.indexOf('function getTweetPermalinkFromArticle(');
  const permalinkEnd = source.indexOf('\nfunction leaderboardCellForArticle(', permalinkStart);
  const getTweetPermalinkFromArticle = Function(
    `${source.slice(permalinkStart, permalinkEnd)}; return getTweetPermalinkFromArticle;`,
  )();
  article.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"]') return [quotePhotoLink, bodyStatusLink, mainPermalink];
    return [];
  };
  expect(getTweetPermalinkFromArticle(article)).toBe('https://x.com/icycat/status/2135049504089080103');
});

it('ignores unlinked <time> elements inside a legacy quote card in getTweetDataForArticle', () => {
  const domDataStart = source.indexOf('function getTweetDataForArticle(');
  const domDataEnd = source.indexOf('\n// === Tooltip Container', domDataStart);
  const tweetDataStore = new Map();
  const quoteCard = { tagName: 'DIV' };
  const article = {
    tagName: 'ARTICLE',
    getAttribute: () => null,
    parentElement: { closest: () => null },
    contains: (node) => node === quoteCard,
  };
  const quoteTime = {
    getAttribute: (k) => (k === 'datetime' ? '2026-12-21T14:16:09.000Z' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel.includes('div[role="link"]')) return quoteCard;
      if (sel === 'a[href*="/status/"]') return null;
      return null;
    },
  };
  const mainTime = {
    getAttribute: (k) => (k === 'datetime' ? '2026-12-21T16:27:23.000Z' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return article;
      if (sel === 'a[href*="/status/"]') return { getAttribute: () => '/icycat/status/2135049504089080103' };
      return null;
    },
  };
  const analytics = {
    getAttribute: (k) => ({
      href: '/icycat/status/2135049504089080103/analytics',
      'aria-label': '22 次查看',
    }[k] ?? null),
    closest: (sel) => (sel === 'article[data-testid="tweet"], article' ? article : null),
  };
  article.querySelectorAll = (selector) => {
    if (selector === 'time[datetime]') return [quoteTime, mainTime];
    if (selector === 'a[href*="/status/2135049504089080103/analytics"]') return [analytics];
    if (selector === 'a[href*="/status/2135049504089080103"]') return [analytics];
    return [];
  };

  const getTweetDataForArticle = Function(
    'tweetDataStore',
    `${source.slice(domDataStart, domDataEnd)}; return getTweetDataForArticle;`,
  )(tweetDataStore);

  const data = getTweetDataForArticle(article, '2135049504089080103');
  expect(data).toMatchObject({
    id: '2135049504089080103',
    views: 22,
    createdAt: '2026-12-21T16:27:23.000Z',
  });
});

it('clears a stale velocity badge when a reused article now resolves to an uncached tweet id', () => {
  const staleBadge = {
    removed: false,
    closest: () => article,
    remove() { this.removed = true; },
  };
  const attrs = new Map([
    ['data-xvm-scored', '1'],
    ['data-xvm-scored-id', '2080000000000000000'],
  ]);
  const article = {
    hasAttribute: (k) => attrs.has(k),
    getAttribute: (k) => attrs.get(k) || null,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    querySelectorAll: (sel) => (sel === ':scope .xvm-badge' ? [staleBadge] : []),
  };
  const document = {
    querySelectorAll: () => [article],
    createElement: () => ({ dataset: {}, addEventListener() {} }),
  };
  const renderBadges = Function(
    'document',
    'tweetDataStore',
    'getComputedStyle',
    `
      const velocityThresholds = { trending: 1000, viral: 10000 };
      const leaderboardEnabled = false;
      const getTweetIdFromArticle = () => '2135049504089080103';
      const getTweetDataForArticle = () => null;
      const computeScore = () => ({ velocity: 0, score: 0 });
      const formatVelocity = String;
      const i18n = (key) => key;
      const getTooltip = () => ({ contains: () => false, style: {} });
      const hideTooltip = () => {};
      const renderBookmarkTimelineBadges = () => {};
      const renderBookmarkCounts = () => {};
      const renderViewCounts = () => {};
      const renderLeaderboard = () => {};
      ${renderBadgesSource}
      return renderBadges;
    `,
  )(document, new Map(), () => ({ display: 'block', flexDirection: 'column' }));

  renderBadges();

  expect(staleBadge.removed).toBe(true);
  expect(article.hasAttribute('data-xvm-scored')).toBe(false);
  expect(article.hasAttribute('data-xvm-scored-id')).toBe(false);
});

it('does not steal prose status links or embedded tweet links on an uncached X Article (twitterArticleReadView)', () => {
  // Real X Article DOM shape (e.g. /icycat/article/2033096808076030044 or nested
  // twitterArticleReadView inside /icycat/status/2033096808076030044) when freshly
  // published (0 views, no /analytics link yet), while a tweet linked in the article
  // body or inside an embedded simpleTweet/card.wrapper IS cached in tweetDataStore.
  const tweetDataStore = new Map([
    ['2032858943874281782', { views: 561907, createdAt: '2026-03-14T16:38:35.000Z' }],
    ['2033045067880083947', { views: 88000, createdAt: '2026-03-15T04:58:10.000Z' }],
  ]);

  const richText = { tagName: 'DIV' };
  const simpleTweet = { tagName: 'DIV' };
  const cardWrapper = { tagName: 'DIV' };
  const readView = {
    tagName: 'ARTICLE',
    getAttribute: (k) => (k === 'data-testid' ? 'twitterArticleReadView' : null),
    contains: (node) => node === richText || node === simpleTweet || node === cardWrapper,
    parentElement: null,
  };
  const proseStatusLink = {
    getAttribute: (k) => (k === 'href' ? 'https://x.com/yan5xu/status/2032858943874281782' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return readView;
      if (sel.includes('[data-testid="longformRichTextComponent"]')) return richText;
      return null;
    },
  };
  const embeddedCardLink = {
    getAttribute: (k) => (k === 'href' ? '/yunbiyun/status/2033045067880083947' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return readView;
      if (sel.includes('[data-testid="simpleTweet"]')) return simpleTweet;
      return null;
    },
  };
  const previewCardLink = {
    getAttribute: (k) => (k === 'href' ? '/yunbiyun/status/2033045067880083947' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return readView;
      if (sel.includes('[data-testid="card.wrapper"]')) return cardWrapper;
      return null;
    },
  };
  const coverArticleLink = {
    getAttribute: (k) => (k === 'href' ? '/icycat/article/2033096808076030044/media/2033093819596742657' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return readView;
      return null;
    },
  };
  const proseAnalyticsLink = {
    getAttribute: (k) => (k === 'href' ? 'https://x.com/yan5xu/status/2032858943874281782/analytics' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return readView;
      if (sel.includes('[data-testid="longformRichTextComponent"]')) return richText;
      return null;
    },
  };
  readView.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"][href*="/analytics"]') return [proseAnalyticsLink];
    if (selector === 'a[href*="/status/"]') return [proseAnalyticsLink, proseStatusLink, embeddedCardLink, previewCardLink];
    if (selector === 'a[href*="/article/"]') return [coverArticleLink];
    return [];
  };

  const getTweetIdFromArticle = Function(
    'tweetDataStore',
    `${getTweetIdFromArticleSource}; return getTweetIdFromArticle;`,
  )(tweetDataStore);

  // Must resolve to the X Article's own id from its cover /article/<id> link,
  // never to the linked/embedded tweet (even a pasted /analytics link) inside the article body.
  expect(getTweetIdFromArticle(readView)).toBe('2033096808076030044');

  // Even without a cover /article/ link, it must return null instead of stealing prose links.
  readView.querySelectorAll = (selector) => {
    if (selector === 'a[href*="/status/"][href*="/analytics"]') return [proseAnalyticsLink];
    if (selector === 'a[href*="/status/"]') return [proseAnalyticsLink, proseStatusLink, embeddedCardLink, previewCardLink];
    return [];
  };
  expect(getTweetIdFromArticle(readView)).toBeNull();

  // An embedded <article data-testid="tweet"> INSIDE longformRichTextComponent / simpleTweet
  // must still resolve its OWN id (its ancestors are outside the inner article).
  const embeddedArticle = {
    tagName: 'ARTICLE',
    getAttribute: (k) => (k === 'data-testid' ? 'tweet' : null),
    contains: () => false,
  };
  const embeddedOwnLink = {
    getAttribute: (k) => (k === 'href' ? '/yan5xu/status/2032858943874281782' : null),
    closest(sel) {
      if (sel === 'article[data-testid="tweet"], article') return embeddedArticle;
      if (sel.includes('[data-testid="simpleTweet"]')) return simpleTweet;
      if (sel.includes('[data-testid="longformRichTextComponent"]')) return richText;
      return null;
    },
  };
  embeddedArticle.querySelectorAll = (selector) => {
    if (selector === '[data-testid="User-Name"] a[href*="/status/"], .x-middot-group a[href*="/status/"]') return [embeddedOwnLink];
    if (selector === 'a[href*="/status/"]') return [embeddedOwnLink];
    return [];
  };
  expect(getTweetIdFromArticle(embeddedArticle)).toBe('2032858943874281782');

  // Sibling modules must also ignore X Article rich-text / simpleTweet / card.wrapper links.
  const cfSource = readFileSync(resolve(process.cwd(), 'src/premium/content-filter/filter.js'), 'utf8');
  const cfStart = cfSource.indexOf('  function getTweetIdFromArticle(art)');
  const cfEnd = cfSource.indexOf('\n  function pathStatusId(', cfStart);
  const cfGetId = Function(`${cfSource.slice(cfStart, cfEnd)}; return getTweetIdFromArticle;`)();
  expect(cfGetId(readView)).toBeNull();

  const rfSource = readFileSync(resolve(process.cwd(), 'src/premium/rate-filter/filter.js'), 'utf8');
  const rfStart = rfSource.indexOf('  const _artMeta = new WeakMap();');
  const rfEnd = rfSource.indexOf('\n  function articleTweetId(', rfStart);
  readView.closest = () => null;
  const rfMeta = Function(`${rfSource.slice(rfStart, rfEnd)}; return articleMeta;`)();
  expect(rfMeta(readView).tid).toBeNull();

  const bmSource = readFileSync(resolve(process.cwd(), 'bookmark-menu.js'), 'utf8');
  const bmStart = bmSource.indexOf('  function getTweetIdFromButton(btn)');
  const bmEnd = bmSource.indexOf('\n  async function fetchFoldersDirect(', bmStart);
  const bmGetId = Function(`${bmSource.slice(bmStart, bmEnd)}; return getTweetIdFromButton;`)();
  expect(bmGetId({ closest: () => readView })).toBeNull();
});

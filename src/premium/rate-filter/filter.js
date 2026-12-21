// === Premium feature: X tweet rate filter (M1 step 1) ===
//
// Ported from PoC repo `x-tweet-rate-filter` (commits 70a1bc3 / 404d7bb /
// 0d96b82, see #42 thread). Gated by window.__xvmPro.isFeatureEnabled.
//
// Filters X Home / List / Profile / Tweet-detail timelines by double-threshold:
//   keep = (views/min > rateThreshold) OR (views > absoluteThreshold)
// Short tweets and X Articles use independent threshold pairs.
//
// Loaded in MAIN world after lib/x-net-hook.js + premium/license/gate.js.
// Tightly coupled to window.__xvmNet (net hook) and window.__xvmPro (gate).
//
// Settings persistence and popup UI land in step C (popup re-design). For
// step 1 we hardcode DEFAULT_SETTINGS so the feature is live and tunable
// only via the dev console: `window.__xvmRateFilter.updateSettings({...})`.

(() => {
  if (window.__xvmRateFilter) {
    window.__xvmRateFilter.reset();
    return;
  }

  // === Gate check ===
  // Premium feature modules MUST query the gate at activation time. We also
  // subscribe to tier changes so revoke-on-expiry works at runtime without
  // a page reload.
  function gateOpen() {
    return window.__xvmPro?.isFeatureEnabled('rate-filter') === true;
  }

  // === Settings ===
  // Defaults locked 2026-05-19 popup-redesign (Accordion C + minimal shadcn):
  //   - enabled: false (opt-in; users never get surprised by hidden tweets)
  //   - thresholds bumped after user testing showed 50/10/2000 was too
  //     aggressive on quiet timelines; new 1000/1000/10000/10000 keeps
  //     virality-actually-passing tweets only.
  // popup-rate-filter.js DEFAULTS mirror these values; contract test pins
  // both files identical.
  // In-memory bootstrap defaults. Scope flags are all-OFF so the gap
  // between activate() and the first XVM_RATE_SETTINGS_UPDATE arriving
  // from isolated.js doesn't accidentally filter under all scopes for
  // any GraphQL response that races our settings sync. Popup DEFAULTS
  // and these MUST stay in lock-step (covered by a contract test).
  let SETTINGS = {
    enabled: false,
    shortRateThreshold: 1000,
    shortAbsoluteThreshold: 10000,
    longRateThreshold: 1000,
    longAbsoluteThreshold: 10000,
    scopeHome: false,
    scopeList: false,
    scopeProfile: false,
    scopeStatus: false,
  };

  function updateSettings(patch) {
    if (!patch || typeof patch !== 'object') return;
    // Legacy migration: pre-redesign storage had a master `enabled: false`
    // gate. Treat that as "all scopes off" so an extension update doesn't
    // surprise users with newly-enabled filtering.
    const legacyDisabled = patch.enabled === false && !patch.__scopeMigratedV2;
    const merged = { ...SETTINGS, ...patch };
    if (legacyDisabled) {
      merged.scopeHome = false;
      merged.scopeList = false;
      merged.scopeProfile = false;
      merged.scopeStatus = false;
    }
    SETTINGS = merged;
    // Preserve d.scope across re-classify — otherwise per-decision gating
    // in applyHidesNow can't tell which scope a decision belongs to and
    // the un-hide path for "toggle this scope off" never runs. Materialize
    // a fallback to defend against any legacy entry missing scope.
    for (const [id, d] of decisions) {
      if (!d.raw) continue;
      const resolved = d.scope || _lastActiveScope || scopeFromPath() || 'home';
      decisions.set(id, { ...classify(d.raw), raw: d.raw, scope: resolved });
    }
    applyHidesNow();
  }

  function anyScopeEnabled() {
    return SETTINGS.enabled === true && (
      SETTINGS.scopeHome === true
      || SETTINGS.scopeList === true
      || SETTINGS.scopeProfile === true
      || SETTINGS.scopeStatus === true
    );
  }

  // === State ===
  // tweetId -> { hide, isLong, reason, raw, scope }
  // Map preserves insertion order; we use that for LRU eviction so long
  // sessions on /home (TweetDetail fires per reply expansion) don't
  // accumulate unbounded entries.
  const DECISIONS_MAX = 5000;
  const decisions = new Map();
  function rememberDecision(id, value) {
    if (decisions.has(id)) decisions.delete(id);
    decisions.set(id, value);
    if (decisions.size > DECISIONS_MAX) {
      const oldest = decisions.keys().next().value;
      if (oldest !== undefined) decisions.delete(oldest);
    }
  }
  const counted = new Set();
  const HIDE_ATTR = 'data-xvm-rate-hidden';

  // Listen for settings pushed from isolated.js (popup wrote
  // chrome.storage.local.xvm_rate_filter_v1 → isolated.js relays).
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.type === 'XVM_RATE_SETTINGS_UPDATE' && event.data.settings) {
      updateSettings(event.data.settings);
    }
  });

  // === Endpoint whitelist ===
  const SCOPE_SETTING_KEY = {
    home: 'scopeHome',
    list: 'scopeList',
    profile: 'scopeProfile',
    status: 'scopeStatus',
  };
  const RESERVED_PROFILE_PATHS = new Set([
    'compose', 'explore', 'home', 'i', 'jobs', 'messages', 'notifications',
    'search', 'settings',
  ]);

  function scopeFromPath(pathname = window.location.pathname) {
    const path = String(pathname || '/').split('?')[0].replace(/\/+$/, '') || '/';
    if (path === '/' || path === '/home') return 'home';
    if (/^\/i\/lists\/[^/]+/.test(path) || /^\/[^/]+\/lists\/[^/]+/.test(path)) return 'list';
    if (/^\/[^/]+\/status\/\d+/.test(path)) return 'status';
    const m = path.match(/^\/([^/]+)$/);
    if (m && !RESERVED_PROFILE_PATHS.has(m[1])) return 'profile';
    return null;
  }

  function scopeEnabled(scope) {
    if (SETTINGS.enabled !== true) return false;
    const key = SCOPE_SETTING_KEY[scope];
    return !key || SETTINGS[key] === true;
  }

  // Tracks the scope of the most recent GraphQL response observed on this
  // page. Authoritative for "what data is currently rendered" — URL path
  // is unreliable on /home pinned-list tabs where the URL says home but
  // the responses are ListLatestTweetsTimeline.
  let _lastActiveScope = null;

  // Used only by _debug consumers (bb-browser repro / popup probe). The
  // hot path is per-decision gating in applyHidesNow.
  function currentPageScopeEnabled() {
    const scope = _lastActiveScope || scopeFromPath();
    return !!scope && scopeEnabled(scope);
  }

  const ENDPOINT_MATCHERS = [
    { re: /\/i\/api\/graphql\/[^/]+\/HomeTimeline\b/,             scope: 'home' },
    { re: /\/i\/api\/graphql\/[^/]+\/HomeLatestTimeline\b/,       scope: 'home' },
    { re: /\/i\/api\/graphql\/[^/]+\/ListLatestTweetsTimeline\b/, scope: 'list' },
    { re: /\/i\/api\/graphql\/[^/]+\/UserTweets\b/,              scope: 'profile' },
    { re: /\/i\/api\/graphql\/[^/]+\/UserTweetsAndReplies\b/,    scope: 'profile' },
    { re: /\/i\/api\/graphql\/[^/]+\/TweetDetail\b/,             scope: 'status' },
    { re: /\/(?:i\/api\/)?graphql(?:\?|$)/,                      scope: null },
  ];

  // === Net hook subscription ===
  // Race condition fix (dev2 bug, Codex root-cause):
  //   activate() runs at module load when gate.js still reports 'free'
  //   (fail-closed default before isolated.js async-pushes the real tier).
  //   The original code returned early from activate() so subscribe()
  //   never ran; when tier later flipped to 'trial' via onTierChange,
  //   subscribe() was never re-invoked → net hook had no listener for X
  //   GraphQL responses → decisions map stayed empty → applyHidesNow()
  //   was a no-op.
  //   Fix: make subscribe() idempotent + invoke it from onTierChange.
  let subscribed = false;
  function subscribe() {
    if (subscribed) return;
    if (!window.__xvmNet) {
      // x-net-hook not yet loaded — defensive. Manifest order should
      // guarantee this never fires.
      console.warn('[xvm rate-filter] __xvmNet missing — skipping subscription');
      return;
    }
    subscribed = true;
    for (const { re, scope } of ENDPOINT_MATCHERS) {
      window.__xvmNet.onResponse(re, async ({ response, source }) => {
        if (!gateOpen()) return;
        const effectiveScope = scope || scopeFromPath();
        if (!effectiveScope) return;
        // Always broadcast the active GraphQL scope so the leaderboard's
        // hot toggle reflects the actual data source.
        _lastActiveScope = effectiveScope;
        window.postMessage({ type: 'XVM_RATE_FILTER_ACTIVE_SCOPE', scope: effectiveScope }, '*');
        // Always scan + populate decisions even when the scope is OFF.
        // Otherwise toggling the scope ON later finds an empty decisions
        // map (the responses that built the current DOM were discarded)
        // and applyHidesNow can't hide already-rendered tweets — user
        // sees toggle flip with no visual effect. Per-decision gating
        // in applyHidesNow controls the visible hide/show.
        let data;
        try {
          if (source === 'fetch') data = await response.clone().json();
          else data = response.json();
        } catch (_) { return; }
        scanForTweets(data, effectiveScope);
        // Batch with MutationObserver fires — multiple GraphQL responses
        // arriving back-to-back (e.g. cold-start replay) become one
        // applyHidesNow rather than N synchronous DOM passes.
        scheduleApply();
      });
    }
  }

  // === Tweet scanner ===
  // `scope` flows through so each decision remembers which endpoint
  // provided its data. applyHidesNow gates per-decision on that scope,
  // not on whatever `_lastActiveScope` happens to be when it runs —
  // otherwise interleaved Home/List responses would flap the gate.
  function scanForTweets(obj, scope) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.tweet_results?.result) {
      const raw = extractRaw(obj.tweet_results.result);
      if (raw && raw.id) {
        // Always materialize a non-undefined scope so the per-decision
        // gate in applyHidesNow can't fall through to "no gate". Fall
        // back chain handles edge cases where a legacy decision is
        // re-scanned without an explicit caller-provided scope.
        const resolved = scope || _lastActiveScope || scopeFromPath() || 'home';
        rememberDecision(raw.id, { ...classify(raw), raw, scope: resolved });
      }
    }
    if (Array.isArray(obj)) {
      for (const item of obj) scanForTweets(item, scope);
    } else {
      for (const k of Object.keys(obj)) {
        if (k === 'tweet_results') continue;
        const v = obj[k];
        if (v && typeof v === 'object') scanForTweets(v, scope);
      }
    }
  }

  function extractRaw(result) {
    const tweet = result.tweet || result;
    const legacy = tweet?.legacy || {};
    const details = tweet?.details || null;
    const id = String(legacy.id_str || tweet?.rest_id || '');
    if (!id || (!tweet?.legacy && !details && !tweet?.counts)) return null;
    const rt = legacy.retweeted_status_result?.result || tweet?.retweeted_status_results?.result;
    if (rt) return extractRaw(rt);
    // Tweets whose view counter is disabled / missing used to slip
    // through the filter entirely (return null). Treat them as 0 views
    // so the rate threshold catches them — a tweet hiding its view
    // count is a strong negative signal for a velocity filter.
    const rawViews = tweet.views?.count ?? tweet.view_count?.count ?? tweet.ext_views?.count ?? tweet.counts?.views?.count ?? tweet.counts?.views;
    const views = parseInt(rawViews, 10) || 0;
    const rawCreated = legacy.created_at ?? details?.created_at_ms ?? tweet.created_at;
    let createdAt = '';
    if (typeof rawCreated === 'number' && Number.isFinite(rawCreated) && rawCreated > 0) {
      createdAt = new Date(rawCreated < 1e12 ? rawCreated * 1000 : rawCreated).toISOString();
    } else if (typeof rawCreated === 'string' && /^\d{10,16}$/.test(rawCreated)) {
      const n = Number(rawCreated);
      createdAt = new Date(n < 1e12 ? n * 1000 : n).toISOString();
    } else if (typeof rawCreated === 'string') {
      createdAt = rawCreated;
    }
    return {
      id,
      views,
      createdAt,
      isArticle: !!tweet.article?.article_results?.result,
    };
  }

  // === Classification ===
  function minutesSince(createdAt) {
    const t = Date.parse(createdAt);
    if (!Number.isFinite(t)) return 1;
    return Math.max(1, (Date.now() - t) / 60000);
  }

  function classify(raw) {
    const mins = minutesSince(raw.createdAt);
    const rate = raw.views / mins;
    const isLong = !!raw.isArticle;
    const rateThr = isLong ? SETTINGS.longRateThreshold : SETTINGS.shortRateThreshold;
    const absThr  = isLong ? SETTINGS.longAbsoluteThreshold : SETTINGS.shortAbsoluteThreshold;
    const keep = rate > rateThr || raw.views > absThr;
    return {
      hide: !keep,
      isLong,
      reason: keep
        ? `keep (rate=${rate.toFixed(1)} abs=${raw.views})`
        : `hide (rate=${rate.toFixed(1)}≤${rateThr} abs=${raw.views}≤${absThr})`,
    };
  }

  // === DOM hide ===
  // We hide the surrounding `cellInnerDiv` rather than the `article` itself.
  // X wraps each timeline item — tweet + any attached reply-expansion
  // controls ("Show more replies") — in a single [data-testid=cellInnerDiv]
  // cell. Hiding the inner article alone left the reply-expansion stub
  // visible, producing a string of empty "显示更多回复" links in the timeline
  // (Codex dev3 bb-browser repro). The data-attribute marker stays on the
  // article so tracking selectors (e.g. revoke's [data-xvm-rate-hidden])
  // keep working.
  // Root attribute toggle: a single style invalidation reveals/conceals
  // every marked article instead of N inline-style writes. The class
  // marker stays on per-tweet attributes; only the root flag is touched
  // on user-driven on/off, eliminating the layout thrash we used to get
  // when revoke() walked dozens of articles synchronously.
  const FILTER_ROOT_ATTR = 'data-xvm-rate-filter-on';
  function setRootFilterActive(active) {
    const html = document.documentElement;
    const prev = html.hasAttribute(FILTER_ROOT_ATTR);
    if (active) {
      if (!prev) html.setAttribute(FILTER_ROOT_ATTR, '1');
    } else if (prev) {
      html.removeAttribute(FILTER_ROOT_ATTR);
    }
    // If we just changed visibility for a batch of cells, kick X's
    // virtualizer to re-measure them immediately. Without this, X's
    // ResizeObserver / scroll handler runs a frame or two later and the
    // user sees cells briefly piled on the same translateY before the
    // virtualizer redistributes them. Dispatching a synthetic scroll +
    // bumping scrollTop by one pixel and back forces X to recompute
    // per-cell translateY in the same frame the CSS reveal happens in.
    if (prev !== active) nudgeXVirtualizer();
  }
  let _nudgeScheduled = false;
  function nudgeXVirtualizer() {
    if (_nudgeScheduled) return;
    _nudgeScheduled = true;
    const run = () => {
      _nudgeScheduled = false;
      try {
        const scroller = document.scrollingElement || document.documentElement;
        if (scroller) {
          const y = scroller.scrollTop;
          scroller.scrollTop = y + 1;
          scroller.scrollTop = y;
        }
        window.dispatchEvent(new Event('scroll'));
      } catch (_) {}
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  // The permalink you navigated to is the one tweet you explicitly asked
  // for, so it is never a filter candidate - replies under it still are.
  // content-filter already draws this line (replyArticles() starts below
  // mainArticleIndex); rate-filter had no equivalent, so opening a slow
  // post's own page hid the post and left you staring at its replies.
  function pathStatusId(pathname = window.location?.pathname) {
    const m = String(pathname || '').match(/\/(?:status|article)\/(\d+)/);
    return m ? m[1] : '';
  }

  function applyHidesNow() {
    const active = gateOpen() && anyScopeEnabled();
    setRootFilterActive(active);
    if (!active) {
      // CSS handles the visual revoke instantly via the root flag;
      // per-cell attributes stay so a future ON re-applies in one
      // style recalc. No per-article iteration here.
      return;
    }
    const arts = document.querySelectorAll('article[data-testid="tweet"], article');
    const focusedId = pathStatusId();
    for (const art of arts) {
      if (art.parentElement?.closest?.('article[data-testid="tweet"], article')) continue;
      if (art.tagName === 'ARTICLE' && art.getAttribute?.('data-testid') !== 'tweet'
        && !art.querySelector?.('a[href*="/status/"], [data-engagement-action], .x-middot-group')) {
        continue;
      }
      const meta = articleMeta(art);
      const tid = meta.tid;
      if (!tid) continue;
      if (tid === focusedId) {
        // Unconditional: also clears a mark inherited from the timeline the
        // user clicked through from.
        if (art.hasAttribute(HIDE_ATTR)) {
          art.removeAttribute(HIDE_ATTR);
          (meta.cell || art).removeAttribute(HIDE_ATTR);
        }
        continue;
      }
      const d = decisions.get(tid);
      if (!d) continue;
      const cell = meta.cell;
      const isMarked = art.hasAttribute(HIDE_ATTR);
      if (d.scope && !scopeEnabled(d.scope)) {
        if (isMarked) {
          art.removeAttribute(HIDE_ATTR);
          cell.removeAttribute(HIDE_ATTR);
        }
        continue;
      }
      if (d.hide) {
        if (!isMarked) {
          art.setAttribute(HIDE_ATTR, d.reason);
          // Cell also gets the attribute so the CSS selector targets the
          // wrapper (which hides both tweet + "show more replies" stub
          // — see comment on cellForArticle).
          cell.setAttribute(HIDE_ATTR, d.reason);
          if (!counted.has(tid)) counted.add(tid);
        }
      } else if (isMarked) {
        art.removeAttribute(HIDE_ATTR);
        cell.removeAttribute(HIDE_ATTR);
      }
    }
  }

  // WeakMap-cached lookup: parsing href + closest() per article per
  // applyHidesNow call adds up fast on a busy timeline. Articles get
  // GC'd when X unmounts them so the WeakMap doesn't pin memory.
  const _artMeta = new WeakMap();
  function articleMeta(art) {
    let m = _artMeta.get(art);
    if (m) return m;
    const EMBEDDED_SEL = 'div[role="link"], [data-testid="simpleTweet"]';
    const BODY_SEL = '[data-testid="tweetText"], div[dir="auto"][lang], [data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"], [data-testid="card.wrapper"]';
    const isOwnNode = (node) => {
      if (!node) return false;
      if (node.closest && node.closest('article[data-testid="tweet"], article') !== art) return false;
      const embeddedEl = node.closest?.(EMBEDDED_SEL);
      if (embeddedEl && embeddedEl !== art && (!art.contains || art.contains(embeddedEl))) return false;
      return true;
    };
    const isInTweetBody = (node) => {
      const bodyEl = node?.closest?.(BODY_SEL);
      return Boolean(bodyEl && bodyEl !== art && (!art.contains || art.contains(bodyEl)));
    };
    const ownNodes = (selector) => Array.from(art.querySelectorAll?.(selector) || []).filter(isOwnNode);
    const idFromLink = (node) => node?.getAttribute?.('href')?.match(/\/status\/(\d+)(?:[/?#]|$)/)?.[1] || null;

    let tid = idFromLink(ownNodes('a[href*="/status/"][href*="/analytics"]').find((node) => !isInTweetBody(node)))
      || idFromLink(ownNodes('[data-testid="User-Name"] a[href*="/status/"], .x-middot-group a[href*="/status/"]')[0]);
    if (!tid) {
      for (const timeEl of ownNodes('time')) {
        const timeLink = timeEl.closest?.('a[href*="/status/"]');
        if (timeLink && isOwnNode(timeLink) && !isInTweetBody(timeLink)) {
          tid = idFromLink(timeLink);
          if (tid) break;
        }
      }
    }
    if (!tid) {
      const allStatusLinks = Array.from(art.querySelectorAll?.('a[href*="/status/"]') || []);
      const ownStatusLinks = allStatusLinks.filter((node) => isOwnNode(node) && !isInTweetBody(node));
      const exactPermalink = ownStatusLinks.find((node) => /\/status\/\d+(?:[?#]|$)/.test(node.getAttribute?.('href') || ''));
      const fallbackLink = exactPermalink
        || ownStatusLinks[0]
        || (!allStatusLinks.length ? art.querySelector?.('a[href*="/status/"]') : null);
      if (fallbackLink && isOwnNode(fallbackLink) && !isInTweetBody(fallbackLink)) {
        tid = idFromLink(fallbackLink);
      }
    }
    if (!tid && art.getAttribute?.('data-testid') === 'twitterArticleReadView') {
      const ownArticleLink = ownNodes('a[href*="/article/"]').find((node) => !isInTweetBody(node));
      tid = ownArticleLink?.getAttribute?.('href')?.match(/\/article\/(\d+)(?:[/?#]|$)/)?.[1] || null;
      if (!tid) {
        const parentArt = art.parentElement?.closest?.('article[data-testid="tweet"], article');
        if (parentArt && parentArt !== art) tid = articleMeta(parentArt).tid;
      }
      if (!tid && typeof location !== 'undefined') {
        tid = (location?.pathname || '').match(/\/(?:status|article)\/(\d+)/)?.[1] || null;
      }
    }
    const cell = art.closest('[data-testid="cellInnerDiv"]') || art;
    m = { tid, cell };
    if (tid) _artMeta.set(art, m);
    return m;
  }
  function articleTweetId(art) { return articleMeta(art).tid; }
  function cellForArticle(art) { return articleMeta(art).cell; }

  // === Tier revoke at runtime ===
  // If user's tier drops mid-session (trial expired / license revoked),
  // un-hide everything we previously hid so they regain Free behavior.
  // Tier revoke (Pro → Free): the root flag alone hides the CSS effect
  // instantly, but we also clear individual markers so leftover state
  // doesn't reappear if the user re-upgrades and any in-flight scan
  // mis-fires before reclassify catches up.
  function revoke() {
    setRootFilterActive(false);
    document.querySelectorAll(`[${HIDE_ATTR}]`).forEach((node) => {
      node.removeAttribute(HIDE_ATTR);
    });
  }

  window.__xvmPro?.onTierChange((tier) => {
    if (!gateOpen()) {
      revoke();
      return;
    }
    // Gate just opened → register the net hook (no-op if already
    // subscribed) so future GraphQL responses are observed, and connect
    // the MutationObserver so X virtual-scroll re-mounts keep applying
    // the hide decisions. Both activate() invocations were skipped at
    // fail-closed boot (dev3 root cause #2 — Codex bb-browser confirmed
    // mo.observe never ran). MutationObserver.observe is idempotent
    // for the same target+options.
    subscribe();
    mo.observe(document.documentElement, { childList: true, subtree: true });
    applyHidesNow();
  });

  // === Mutation observer (X virtual scroll re-mounts) ===
  // X mutates the timeline very aggressively during scroll — every
  // hover, every avatar lazy-load, every tween. We only care about
  // mutations that add or remove an article node. Coalesce surviving
  // triggers through requestAnimationFrame so a burst becomes one
  // applyHidesNow pass.
  let _applyScheduled = false;
  function scheduleApply() {
    if (_applyScheduled) return;
    _applyScheduled = true;
    const run = () => { _applyScheduled = false; applyHidesNow(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }
  function nodeContainsArticle(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches?.('article[data-testid="tweet"], article')) return true;
    return !!node.querySelector?.('article[data-testid="tweet"], article');
  }
  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type !== 'childList') continue;
      for (const n of m.addedNodes)   if (nodeContainsArticle(n)) { scheduleApply(); return; }
      for (const n of m.removedNodes) if (nodeContainsArticle(n)) { scheduleApply(); return; }
    }
  });

  // === Bootstrap ===
  function activate() {
    if (!gateOpen()) return;
    subscribe();
    // Observe even while disabled. If the user turns the filter OFF, virtual
    // scroll can remount cells that were hidden earlier; applyHidesNow()
    // will revoke our own markers instead of leaving stale display:none.
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.__xvmRateFilter = {
    updateSettings,
    getSettings: () => ({ ...SETTINGS }),
    decisions, // dev introspection
    reset() {
      subscribed = false;
      decisions.clear();
      counted.clear();
      mo.disconnect();
      revoke();
    },
    _debug: { classify, applyHidesNow, gateOpen, scopeFromPath, scopeEnabled },
  };

  activate();
})();

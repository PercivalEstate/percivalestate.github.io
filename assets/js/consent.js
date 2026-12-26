/* Cookie consent, and Google Analytics with it.

   Under PECR the ICO treats analytics cookies as non-essential, so nothing of
   Google's is loaded until a visitor accepts here: not gtag.js, and not a
   single hit. The pages used to load the tag for everyone under Consent Mode
   with analytics_storage denied. That set no cookie, but it still sent Google
   a cookieless page_view for every visitor who declined or never answered --
   measured in headless Chrome on 28 November 2026 -- which is not what the
   banner says, and it put 183KB of gtag.js in front of all of them. Loading
   the tag only on consent makes the banner literally true and keeps that
   download for the people who said yes.

   Declining after having accepted -- through "change your cookie choice" in
   the privacy policy -- switches the tag off for the rest of the page and
   deletes the cookies it set. Before this, Decline only recorded the answer:
   the tag carried on until the page was left, and the _ga cookies stayed for
   their full two years.

   The choice lives in localStorage rather than a cookie so that declining
   leaves nothing behind but the answer itself. */

(function () {
  var STORAGE_KEY = 'pec-cookie-consent';
  var POLICY_LINK = window.pecPrivacyPolicyHref || '#privacy-policy';
  var GA_ID = 'G-N85MHLCZ5L';

  /* The "change your cookie choice" link, while the banner is open because a
     visitor used it. Answering hands focus back to it; see restoreFocus. */
  var returnFocus = null;

  /* Private browsing and blocked site data make localStorage throw rather than
     return null, so every access is guarded. A visitor whose storage is
     unavailable is simply asked again next time. */
  function readChoice() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }

  /* The answer given on this page, if any. With storage blocked, readChoice()
     cannot see it, and Escape needs to know that a reopened banner has
     already been answered. */
  var answeredHere = null;

  function saveChoice(choice) {
    answeredHere = choice;
    try {
      window.localStorage.setItem(STORAGE_KEY, choice);
    } catch (e) {
      /* Nothing to do: the banner will reappear on the next visit. */
    }
  }

  /* window.gtag is only defined from here, so the guarded track() calls
     anywhere else on the site do nothing at all until a visitor has said yes
     -- they cannot even queue an event for later. Advertising storage is
     denied outright because no advertising feature is used, which is also
     what the privacy policy says. */
  function loadAnalytics() {
    window['ga-disable-' + GA_ID] = false;

    if (typeof window.gtag === 'function') {
      window.gtag('consent', 'update', { analytics_storage: 'granted' });
      return;
    }

    window.dataLayer = window.dataLayer || [];
    window.gtag = function () {
      window.dataLayer.push(arguments);
    };

    window.gtag('consent', 'default', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    window.gtag('js', new Date());
    window.gtag('config', GA_ID);

    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
    document.head.appendChild(script);
  }

  /* ga-disable is Google's own opt-out switch and stops any further hit from
     this page; the consent update stops the tag writing cookies again. */
  function stopAnalytics() {
    window['ga-disable-' + GA_ID] = true;

    if (typeof window.gtag === 'function') {
      window.gtag('consent', 'update', { analytics_storage: 'denied' });
    }

    deleteAnalyticsCookies();
  }

  /* GA sets _ga and _ga_<id> on the widest domain it can, so each one is
     expired on the bare host and on every parent domain short of the top
     level -- for percivalestate.com, that is the host and .percivalestate.com. */
  function deleteAnalyticsCookies() {
    var parts = window.location.hostname.split('.');
    var domains = [''];

    for (var i = 0; i < parts.length - 1; i++) {
      domains.push('; domain=' + parts.slice(i).join('.'));
    }

    document.cookie.split(';').forEach(function (pair) {
      var name = pair.split('=')[0].trim();
      if (!/^_ga(_|$)/.test(name)) return;

      domains.forEach(function (domain) {
        document.cookie =
          name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + domain;
      });
    });
  }

  function buildBanner() {
    var banner = document.createElement('div');
    banner.id = 'cookie-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', 'Cookie consent');
    /* Out of the Tab order but focusable, for when a visitor reopens it, and
       described by its text so that landing on it reads the question out
       rather than just its name. Not modal: nothing else is made inert and
       Tab carries on past it into the page. */
    banner.setAttribute('tabindex', '-1');
    banner.setAttribute('aria-describedby', 'cookie-banner-text');

    var text = document.createElement('p');
    text.id = 'cookie-banner-text';
    text.innerHTML =
      'We would like to use Google Analytics to count visits to this site, ' +
      'which sets a cookie in your browser. It is entirely up to you, and ' +
      'nothing on the site depends on it. See our ' +
      '<a href="' +
      POLICY_LINK +
      '">Privacy Policy</a>.';

    var actions = document.createElement('div');
    actions.className = 'cookie-actions';

    var accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'accept';
    accept.textContent = 'Accept';

    var decline = document.createElement('button');
    decline.type = 'button';
    decline.className = 'decline';
    decline.textContent = 'Decline';

    actions.appendChild(accept);
    actions.appendChild(decline);
    banner.appendChild(text);
    banner.appendChild(actions);

    /* main.js closes any open article when a click reaches <body>. The banner
       sits outside the articles, so without this a click on Accept would also
       shut the privacy policy the visitor was reading. */
    banner.addEventListener('click', function (event) {
      event.stopPropagation();
    });

    /* Escape is the same story: main.js closes the open article when the key
       reaches window, so with the banner reopened over the privacy policy it
       shut the policy and left the banner up. This listens on document, which
       the key reaches first.

       Once there is an answer, the banner can only be open because the
       visitor reopened it, so Escape closes it -- wherever focus is -- and
       the answer stands. Before there is one, Escape does not close it: a
       banner that goes away looks answered when nothing has been recorded.
       The key is then held here only if focus is in the banner, so that
       nothing behind it closes instead; from anywhere else it carries on to
       main.js and closes the open article as it always has. */
    function closeOnEscape(event) {
      if (event.key !== 'Escape' && event.key !== 'Esc') return;

      var choice = readChoice() || answeredHere;
      var answered = choice === 'granted' || choice === 'denied';

      if (!answered && !banner.contains(event.target)) return;

      event.stopPropagation();
      if (answered) close();
    }

    document.addEventListener('keyup', closeOnEscape);

    function close() {
      document.removeEventListener('keyup', closeOnEscape);
      if (banner.parentNode) banner.parentNode.removeChild(banner);
      releaseSpace();
      restoreFocus();
    }

    accept.addEventListener('click', function () {
      saveChoice('granted');
      loadAnalytics();
      close();
    });

    decline.addEventListener('click', function () {
      saveChoice('denied');
      stopAnalytics();
      close();
    });

    return banner;
  }

  /* The banner is fixed to the bottom of the window, and both pages centre
     their content in the full viewport height, so on a short screen it lands
     squarely over the register button. Publishing the room it takes, as
     --cookie-banner-height, lets the layout centre in what is left instead
     of behind it. The value is the banner's height rounded up with half a
     pixel to spare, for the reason below, so it is never less than the
     banner.

     The banner is rarely a whole number of pixels tall (142.08px on a
     320x568 phone, 139.94px at 390x844), and offsetHeight rounds it to the
     nearest pixel, sometimes down. Chrome also scrolls a focused link to a
     whole pixel, which can leave it up to half a pixel past the scroll
     padding. Either way, keyboard focus could stop a fraction of a pixel
     under the banner's top border, so the height is taken unrounded and
     rounded up with half a pixel to spare.

     It is written only when it changes, because the observer below calls
     this on every change to the banner's size. */
  function reserveSpace() {
    var banner = document.getElementById('cookie-banner');
    if (!banner) return;

    var root = document.documentElement;
    var height = Math.ceil(banner.getBoundingClientRect().height + 0.5) + 'px';

    if (root.style.getPropertyValue('--cookie-banner-height') !== height) {
      root.style.setProperty('--cookie-banner-height', height);
    }
    document.body.classList.add('has-cookie-banner');
  }

  /* The banner is first measured as soon as it is added, which on a first
     visit is usually before the web fonts have arrived. In the fallback
     font it can wrap to an extra line -- 165.77px against 147.22px on the
     404 page at 360px wide -- and nothing measured it again short of a
     resize, so the page kept a strip of reserved space that was too big.
     A ResizeObserver measures it again whenever its size changes, whatever
     the cause: fonts arriving, the window changing, or the visitor's text
     size. The new value is written in the next frame rather than inside
     the observer's callback, so a change it causes can never feed back
     into the same frame as a ResizeObserver loop. */
  var bannerObserver = null;

  function watchBanner(banner) {
    if (typeof window.ResizeObserver !== 'function') return;

    bannerObserver = new window.ResizeObserver(function () {
      window.requestAnimationFrame(reserveSpace);
    });
    bannerObserver.observe(banner);
  }

  function releaseSpace() {
    if (bannerObserver) bannerObserver.disconnect();
    bannerObserver = null;
    document.documentElement.style.removeProperty('--cookie-banner-height');
    document.body.classList.remove('has-cookie-banner');
  }

  function showBanner() {
    var banner = document.getElementById('cookie-banner');
    if (banner) return banner;

    banner = buildBanner();
    document.body.appendChild(banner);
    reserveSpace();
    watchBanner(banner);
    return banner;
  }

  /* Removing the banner takes the focused button with it, and the browser
     drops focus to <body>, which leaves a screen reader nowhere in
     particular. When the visitor came from the privacy policy, put them back
     on the link they used -- unless that panel has been closed meanwhile, or
     focus has already moved somewhere else (Safari does not focus a button
     on click, so a mouse answer can leave it wherever it was). */
  function restoreFocus() {
    var target = returnFocus;
    var active = document.activeElement;
    returnFocus = null;

    if (!target || !target.isConnected) return;
    if (!target.getClientRects().length) return;
    if (active && active !== document.body) return;

    target.focus();
  }

  /* Rotating the phone or growing the text reflows the banner to a different
     number of lines, so the reserved strip has to be remeasured. The
     observer above does that where there is one; this covers browsers
     without ResizeObserver. */
  window.addEventListener('resize', function () {
    if (!bannerObserver && document.getElementById('cookie-banner')) {
      reserveSpace();
    }
  });

  function init() {
    var choice = readChoice();

    /* Left by the Community Hall notice, which has gone. Cleared so that the
       consent answer is the only thing the privacy policy has to mention. */
    try {
      window.localStorage.removeItem('pec-campaign-notice');
    } catch (e) {
      /* Storage is blocked, so there is nothing stored to clear. */
    }

    if (choice === 'granted') {
      loadAnalytics();
    } else if (choice !== 'denied') {
      showBanner();
    }

    /* Lets the Cookies section of the privacy policy reopen the banner, so a
       choice can be changed at any time.

       The banner is added at the end of <body>, after the panel the link is
       in, so focus is moved onto it: otherwise a screen reader says nothing
       has happened. Only here, where the visitor asked for it -- the banner
       that appears by itself on a first visit leaves focus alone. It is the
       banner that takes focus rather than Accept, so that nothing is
       preselected and a stray Enter cannot answer for the visitor. */
    var reopen = document.getElementById('cookie-settings');
    if (reopen) {
      reopen.addEventListener('click', function (event) {
        event.preventDefault();
        returnFocus = reopen;
        showBanner().focus();
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

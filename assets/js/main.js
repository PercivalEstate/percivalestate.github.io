/*
	Dimension by HTML5 UP
	html5up.net | @ajlkn
	Free for personal and commercial use under the CCA 3.0 license (html5up.net/license)

	Written against the DOM rather than jQuery. The library was 30KB gzipped --
	more than every other script on the site put together -- and this file was
	the only thing asking for it; slideshow.js and consent.js were already
	written this way.
*/

(function () {
  'use strict';

  var body = document.body,
    header = document.getElementById('header'),
    footer = document.getElementById('footer'),
    main = document.getElementById('main'),
    articles = Array.prototype.filter.call(main.children, function (el) {
      return el.tagName === 'ARTICLE';
    });

  // What jQuery's .hide() and .show() were doing here: set an inline display of
  // none, then clear it again so the stylesheet's own value returns. Clearing is
  // enough because every element these run on -- #main, #header, #footer, the
  // articles and the embed spinners -- is given a display by the stylesheet,
  // which is the case jQuery's extra bookkeeping existed to cover.
  function hide(el) {
    if (el) el.style.display = 'none';
  }

  function show(el) {
    if (el) el.style.display = '';
  }

  // Play initial animations on page load.
  window.addEventListener('load', function () {
    window.setTimeout(function () {
      body.classList.remove('is-preload');
    }, 100);
  });

  // Nav.
  // The divider is drawn at the halfway mark, which only lands between two
  // items when the count is even. Left as a loop over the header's own children
  // so that a second nav would be measured on its own count rather than a
  // combined total.
  Array.prototype.forEach.call(header.children, function (nav) {
    if (nav.tagName !== 'NAV') return;

    var items = nav.querySelectorAll('li');

    // Add "middle" alignment classes if we're dealing with an even number of items.
    if (items.length % 2 === 0) {
      nav.classList.add('use-middle');
      items[items.length / 2].classList.add('is-middle');
    }
  });

  // Main.
  // step counts calls to showArticle and hideArticle. Each finishes on a chain
  // of timers, the last of them (the unlock) 675ms later, and a timer whose
  // call has since been overtaken -- the panel closed or another opened in the
  // meantime -- does nothing, rather than reopening what the newer call closed
  // or showing a second panel over it.
  //
  // opening is the panel a showArticle call is still bringing in: set when the
  // call starts its timers and cleared once the panel is shown, or by any
  // newer call. openedByLink says whether a link followed here brought it
  // in, rather than Back or Forward.
  var delay = 325,
    locked = false,
    step = 0,
    opening = null,
    openedByLink = false;

  // Methods.
  // Content images and Airtable embeds inside the panels carry data-src rather
  // than src. #main article is opacity:0 rather than display:none, and the
  // articles are only hidden once this file runs, so loading="lazy" has a
  // laid-out box to reason about and the browser fetches everything on the
  // home page anyway -- most of a megabyte of maps, and the whole of
  // Airtable's embed bundle, for panels most visitors never open. This hands
  // them over at the moment the panel is actually shown.
  function loadDeferred(article) {
    var deferred = article.querySelectorAll('img[data-src], iframe[data-src]');

    Array.prototype.forEach.call(deferred, function (el) {
      var src = el.getAttribute('data-src');

      el.removeAttribute('data-src');

      if (el.tagName === 'IFRAME') watchEmbed(el, src);

      el.src = src;
    });
  }

  // Each embed sits behind a spinner that only its own load event takes down,
  // so a request that never finishes would leave the spinner -- and the
  // several hundred pixels of space reserved for it -- on screen for good.
  // Give up after a while and offer the content directly instead.
  var embedTimeout = 20000;

  function watchEmbed(iframe, src) {
    var spinner = document.getElementById(iframe.getAttribute('data-spinner')),
      minHeight = iframe.getAttribute('data-min-height'),
      fallback = null,
      timeoutId;

    // The placeholder holds the height the embed will take once it arrives,
    // so the panel does not jump when one replaces the other.
    if (spinner && minHeight) spinner.style.minHeight = minHeight + 'px';

    iframe.addEventListener('load', function () {
      window.clearTimeout(timeoutId);
      hide(spinner);

      // A slow embed can still arrive after the timeout below has given up on
      // it, and then the "could not be loaded" line would sit under a form
      // that plainly has loaded.
      if (fallback) {
        fallback.parentNode.removeChild(fallback);
        fallback = null;
      }

      // Airtable embeds report no height of their own, so the panel would
      // collapse around a zero-height frame without this.
      if (minHeight) iframe.style.minHeight = minHeight + 'px';
    });

    timeoutId = window.setTimeout(function () {
      hide(spinner);

      var link = document.createElement('a');

      fallback = document.createElement('p');
      fallback.className = 'embed-fallback';

      link.href = src;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent =
        'This part of the page could not be loaded. Open it in a new tab.';

      fallback.appendChild(link);
      iframe.parentNode.insertBefore(fallback, iframe.nextSibling);
    }, embedTimeout);
  }

  // Focus.
  // Opening a panel hides the header, so whatever the keyboard was on stops
  // being focusable and the browser drops focus to <body> -- the next Tab
  // then starts over from the top of the document. Move focus into the panel
  // instead, and hand it back to the link that opened it on the way out.
  //
  // Only the outermost open is remembered: About links to #register, and the
  // link that does it sits inside the panel that is about to be hidden, so it
  // is no use as a return target. Clicks inside a panel never reach the
  // listener below -- the articles stop them -- so that link is never caught.
  var returnFocus = null,
    followed = null;

  // Reading document.activeElement in showArticle is too late. Following a
  // fragment link resets focus, and because the article it points at is still
  // display:none there is nothing to hand focus to, so the reset lands on
  // <body> -- all of it before hashchange fires. Catch the link on the way
  // through instead, and let showArticle take it up once the panel it points
  // at is the one being opened.
  //
  // Not set as the return target here, because a link tapped while a panel
  // is still on screen -- the header is back for the last 25ms of a close --
  // closes that panel first, and the close hands focus back and clears the
  // target. Set here, the new link would be cleared with it, and closing the
  // panel it opened would leave focus on <body>.
  //
  // Registered ahead of the handler further down that closes an open panel, so
  // the two keep the order they had under jQuery, which ran delegated handlers
  // before direct ones on the same element whatever order they were bound in.
  // The order matters again below, where a tap stops that handler.
  body.addEventListener('click', function (event) {
    var link = event.target.closest('a[href^="#"]');

    if (!link) return;

    // A click with a modifier is left to the browser, which opens the link in
    // a new tab or window and leaves this page as it is. Nothing opens here,
    // so nothing is remembered: kept, the link would wait for the next time
    // its panel opened some other way -- by Back, say -- and take focus when
    // that panel closed, where Back otherwise leaves it on <body>.
    if (
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      followed = null;
      return;
    }

    followed = link;

    // A panel's link tapped while another panel is still opening. Left to the
    // handler below, the tap would close the first panel, adding a history
    // entry for the home page, and the link would then add one of its own:
    // Back from the second panel would close it, and the next Back would open
    // the first, which was never seen. Instead, the panel switches the way
    // Back and Forward switch panels part-way through a transition, and the
    // link takes the place of the first panel's entry -- when a link followed
    // here added that entry a moment ago. A panel reached by Back or Forward
    // is on an entry the visitor already had, with more history beside it,
    // so the link adds its own after it, as any link does. The link of the
    // panel already opening lets it carry on, and as that opens nothing new,
    // it is not remembered either.
    var target = articleFor(link.hash.substr(1));

    if (!opening || !target) return;

    event.stopImmediatePropagation();

    if (target === opening) {
      event.preventDefault();
      followed = null;
    } else if (openedByLink) {
      event.preventDefault();
      location.replace(link.href);
    }
  });

  // tabindex -1 rather than markup: the articles are only ever focused from
  // here, and a container in the tab order proper would be a stop with
  // nothing to do.
  function focusArticle(article) {
    article.setAttribute('tabindex', '-1');
    article.focus();
  }

  // jQuery's :visible was a box test rather than a style test -- an element at
  // opacity 0 still counted -- and that is the behaviour wanted here, because
  // the header is still transparent for a moment after it is shown again.
  function isVisible(el) {
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  // Closing a panel puts the home page back where it was when the panel
  // opened over it, and then hands focus back to the link that opened it.
  //
  // The template scrolled to the top here instead: the home page comes back
  // at whatever scroll the panel was left at, cut short to its own height --
  // part-way down the header, or at the footer after a long panel. But the
  // top also undid the scroll that handing focus back had made, and could
  // leave the link below the fold or behind the cookie banner. Where the
  // visitor was undoes the panel's scroll just as well. If the link is not
  // fully in view there (after the phone is turned, say), the same scroll
  // brings it in, clear of the banner, unless the visitor would watch the
  // page move to a link that nothing marks (restoreHome). A deep link goes
  // back to the top, where the page was when it opened.
  var homeScroll = 0;

  // The transitions running in the header and footer, where the browser
  // lists them (getAnimations), or none.
  function runningTransitions() {
    var list = [];

    try {
      [header, footer].forEach(function (box) {
        if (!box) return;

        box.getAnimations({ subtree: true }).forEach(function (a) {
          if (!a.transitionProperty || a.playState !== 'running') return;
          if (a.currentTime !== null) list.push(a);
        });
      });
    } catch (e) {
      return [];
    }

    return list;
  }

  // Where an element will be on screen once the header and footer have
  // settled. On a close both come back at scale(0.95) and grow about their
  // centre over 0.325 s. For about a second after the page loads, the
  // header's intro is also still growing its title block (is-preload,
  // main.css). At first the block grows upwards and the nav stays where it
  // is; once the header reaches the top of the page, the block pushes the
  // nav and the footer down. Measured as they are, a link could end 12px
  // short of where it was meant to be because of the scale, and during the
  // intro up to 63px below the window, or 124px under the cookie banner
  // (at 1280x560).
  //
  // So the transitions running in the header and footer are moved to just
  // before their end while the element is measured, and then put back.
  // Nothing is drawn in between, so the intro and the fade carry on as
  // they were. If they cannot be listed or moved, the element is measured
  // as it is, with the scale undone by arithmetic.
  function settledRect(el, running) {
    var moved = [];
    var r = null;

    try {
      running.forEach(function (a) {
        var timing = a.effect.getComputedTiming();

        moved.push([a, a.currentTime]);
        // 1ms before the end, or 1% of the 0.01ms that reduced motion
        // leaves (main.css), where 1ms would land in the delay.
        a.currentTime =
          timing.endTime - Math.min(1, timing.activeDuration / 100);
      });
      r = unscaledRect(el);
    } catch (e) {
      // Measured below instead, as it is.
    } finally {
      moved.forEach(function (m) {
        try {
          m[0].currentTime = m[1];
        } catch (e) {
          // Nothing more can be done for this one.
        }
      });
    }

    return r || unscaledRect(el);
  }

  // An element's rect with the scale its header or footer is at undone.
  function unscaledRect(el) {
    var r = el.getBoundingClientRect();
    var box = el.closest('#header, #footer');
    var t = box ? getComputedStyle(box).transform : 'none';
    var scale = parseFloat(t.split('(')[1]); // matrix(a, ...) or none
    var c;

    if (!scale || scale === 1) return r;

    c = box.getBoundingClientRect();
    c = c.top + c.height / 2;

    return { top: c + (r.top - c) / scale, bottom: c + (r.bottom - c) / scale };
  }

  // While the intro grows the title block upwards, the nav stays where it
  // is but the logo above it moves up, and Chrome's scroll anchoring
  // follows the logo: it scrolls the page back by as much, so a link that
  // restoreHome() has just brought into view slides back below the window
  // (by 67px at 1280x560). So anchoring is turned off on the root while
  // the transitions that change the layout run, and on again when they
  // have ended or been cancelled. Not for longer: anchoring is what keeps
  // the page still while panel images and the Airtable embeds load.
  var anchorHolds = 0;

  function holdAnchoring(running) {
    var root = document.documentElement;
    var done;

    try {
      done = running
        .filter(function (a) {
          return !/^(opacity|transform|filter|box-shadow|(.+-)?color)$/.test(
            a.transitionProperty
          );
        })
        .map(function (a) {
          return a.finished.catch(function () {});
        });
      if (!done.length) return;
      done = Promise.all(done);
    } catch (e) {
      return;
    }

    anchorHolds += 1;
    root.style.overflowAnchor = 'none';

    // Once they end, their last step is still to be laid out, in that same
    // frame (with reduced motion, it is the whole of the change), so turn
    // anchoring back on in the frame after.
    done.then(function () {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          anchorHolds -= 1;
          if (!anchorHolds) root.style.overflowAnchor = '';
        });
      });
    });
  }

  // seen: some of the home page was on screen as the close began.
  function restoreHome(seen) {
    var link = returnFocus;
    var root = document.documentElement;
    var view = window.visualViewport;
    var ring = true;
    var style, running, r, top, bottom;

    returnFocus = null;
    window.scrollTo(0, homeScroll);

    if (!link || !link.isConnected || !isVisible(link)) return;

    // Hand focus back without letting the browser scroll. After a close
    // from the keyboard the browser shows the link's focus ring
    // (:focus-visible, main.css). After a mouse or touch close of a panel
    // opened the same way it does not, and nothing on screen marks the
    // link. Most closes bring the home page back from behind the panel,
    // so bringing the link into view is not seen, and the visitor finds
    // the link they followed. A close that
    // overtakes the opening brings the page back while it is still on
    // screen, and there a scroll to an unmarked link would only move the
    // page in front of them. So in that one case the link is not brought
    // into view and anchoring is not held off: it ends wherever the intro
    // leaves it, below the window or the banner. Where the selector is not
    // supported (Safari before 15.4), matches() throws and the link is
    // brought into view as before.
    link.focus({ preventScroll: true });

    try {
      ring = link.matches(':focus-visible');
    } catch (e) {
      // Unsupported: bring it into view.
    }

    if (!ring && seen) return;

    // Bring it fully into view where it will be, in the same scroll. Keep
    // the room the cookie banner reserves with scroll-padding (consent.css),
    // and in any case 4px at each edge, so that the ring (a 2px outline 2px
    // out) is not cut off when there is no banner. The banner's padding
    // already includes those 4px.
    style = getComputedStyle(root);
    running = runningTransitions();
    r = settledRect(link, running);
    top = Math.max(parseFloat(style.scrollPaddingTop) || 0, 4);
    bottom = Math.max(parseFloat(style.scrollPaddingBottom) || 0, 4);
    bottom = root.clientHeight - bottom;

    // Pinch-zoomed in, only part of the window is on screen: keep the link
    // inside that part as well. In Chrome, scrolling the window carries the
    // zoomed view along with it, so the same scroll does it (measured in
    // Chrome only; it cannot move the zoomed view sideways).
    if (view && view.scale > 1) {
      top = Math.max(top, view.offsetTop + 4);
      bottom = Math.min(bottom, view.offsetTop + view.height - 4);
    }

    holdAnchoring(running);

    if (r.bottom > bottom) window.scrollBy(0, Math.round(r.bottom - bottom));
    else if (r.top < top) window.scrollBy(0, Math.round(r.top - top));
  }

  // A fragment is whatever someone put after the # -- it arrives from the
  // address bar and from other people's links, so it is not necessarily a
  // usable selector. Resolving it as an id and checking the element is one of
  // ours asks nothing of a selector engine, which is what stopped '#a"b' and
  // '#*' throwing back when there was one.
  function articleFor(id) {
    var el = id ? document.getElementById(id) : null;

    return el && articles.indexOf(el) !== -1 ? el : null;
  }

  function activeArticle() {
    for (var i = 0; i < articles.length; i++)
      if (articles[i].classList.contains('active')) return articles[i];

    return null;
  }

  function showArticle(id, initial) {
    var article = articleFor(id);

    // No such article? Bail.
    if (!article) return;

    // Opened by the link just followed? Then that link gets focus back. Back,
    // Forward and a link inside a panel leave the return target as it was.
    var byLink = !!followed && followed.hash === '#' + id;

    if (byLink) returnFocus = followed;

    followed = null;

    loadDeferred(article);

    var mine = ++step;

    opening = null;

    // Opening over the home page? Then this is where closing goes back to.
    if (!body.classList.contains('is-article-visible'))
      homeScroll = window.pageYOffset;

    // Handle lock.

    // Already locked? Speed through "show" steps w/o delays.
    if (locked || initial === true) {
      // Mark as switching.
      body.classList.add('is-switching');

      // Mark as visible.
      body.classList.add('is-article-visible');

      // Deactivate and hide every other article, in case one was part-way
      // through being shown.
      articles.forEach(function (el) {
        el.classList.remove('active');
        if (el !== article) hide(el);
      });

      // Is the home page still on screen? It is in the 325 ms after another
      // panel began opening over it, when a second link or a new hash
      // switches before that panel has appeared, and in the 325 ms after a
      // close has brought it back. Either way it is at the visitor's scroll.
      var homeShown = isVisible(header);

      // Hide header, footer.
      hide(header);
      hide(footer);

      // Show main, article.
      show(main);
      show(article);

      // Activate article.
      article.classList.add('active');

      // Start the panel from the top, as the slow path does, so that it does
      // not open part-way down. A deep link is left as it was.
      if (homeShown && !initial) window.scrollTo(0, 0);

      // A deep link arrives with focus on <body> and no header behind the
      // panel to tab through, so there is nothing to move and, later,
      // nothing to give back.
      if (!initial) focusArticle(article);

      // Unlock.
      locked = false;

      // Unmark as switching.
      window.setTimeout(
        function () {
          body.classList.remove('is-switching');
        },
        initial ? 1000 : 0
      );

      return;
    }

    // Lock.
    locked = true;

    opening = article;
    openedByLink = byLink;

    // Article already visible? Just swap articles.
    if (body.classList.contains('is-article-visible')) {
      // Deactivate current article.
      var current = activeArticle();

      if (current) current.classList.remove('active');

      // Show article.
      window.setTimeout(function () {
        if (mine !== step) return;

        // Hide current article.
        hide(current);

        // Show article.
        show(article);

        // Activate article.
        window.setTimeout(function () {
          if (mine !== step) return;

          opening = null;

          article.classList.add('active');

          focusArticle(article);

          // Window stuff.
          window.scrollTo(0, 0);

          // Unlock, unless a newer call holds the lock now.
          window.setTimeout(function () {
            if (mine === step) locked = false;
          }, delay);
        }, 25);
      }, delay);
    }

    // Otherwise, handle as normal.
    else {
      // Mark as visible.
      body.classList.add('is-article-visible');

      // Show article.
      window.setTimeout(function () {
        if (mine !== step) return;

        // Hide header, footer.
        hide(header);
        hide(footer);

        // Show main, article.
        show(main);
        show(article);

        // Activate article.
        window.setTimeout(function () {
          if (mine !== step) return;

          opening = null;

          article.classList.add('active');

          focusArticle(article);

          // Window stuff.
          window.scrollTo(0, 0);

          // Unlock, unless a newer call holds the lock now.
          window.setTimeout(function () {
            if (mine === step) locked = false;
          }, delay);
        }, 25);
      }, delay);
    }
  }

  function hideArticle(addState) {
    var article = activeArticle();

    // Article not visible? Bail.
    if (!body.classList.contains('is-article-visible')) return;

    // Add state? Not if the address has already lost its fragment -- a second
    // close before the first has finished, or a tap on the header as it comes
    // back -- since a second entry for the same address would make the first
    // press of Back do nothing.
    if (addState === true && location.hash)
      history.pushState(null, null, location.pathname + location.search);

    var mine = ++step;

    opening = null;

    // Handle lock.

    // Already locked? Speed through "hide" steps w/o delays.
    if (locked) {
      // Is any of the home page still on screen? Only when this close
      // overtakes an opening that is still fading it out: once the panel
      // has appeared, the header is display: none. Read before the header
      // is shown again, because shown from display: none it does not fade
      // in, and reads as opaque at once.
      var seen =
        isVisible(header) && parseFloat(getComputedStyle(header).opacity) > 0;

      // Mark as switching.
      body.classList.add('is-switching');

      // Deactivate and hide every article: one being shown is not active
      // yet, so activeArticle() would miss it.
      articles.forEach(function (el) {
        el.classList.remove('active');
        hide(el);
      });

      // Hide main.
      hide(main);

      // Show footer, header.
      show(footer);
      show(header);

      // Unmark as visible.
      body.classList.remove('is-article-visible');

      // Unlock.
      locked = false;

      // Unmark as switching.
      body.classList.remove('is-switching');

      // The header is back and unblurred, so the link that opened the panel
      // can hold focus again.
      restoreHome(seen);

      return;
    }

    // Lock.
    locked = true;

    // Deactivate article.
    if (article) article.classList.remove('active');

    // Hide article.
    window.setTimeout(function () {
      if (mine !== step) return;

      // Hide article, main.
      hide(article);
      hide(main);

      // Show footer, header.
      show(footer);
      show(header);

      // Unmark as visible.
      window.setTimeout(function () {
        if (mine !== step) return;

        body.classList.remove('is-article-visible');

        // The header is back and unblurred, so the link that opened the panel
        // can hold focus again. It was hidden until now.
        restoreHome(false);

        // Unlock, unless a newer call holds the lock now.
        window.setTimeout(function () {
          if (mine === step) locked = false;
        }, delay);
      }, 25);
    }, delay);
  }

  // Articles.
  articles.forEach(function (article) {
    // Close.
    // A bare <div> is unreachable without a mouse, so it carries a button role
    // and a tab stop, and answers Enter and Space the way a real button would.
    // Escape still closes the panel from anywhere.
    function close() {
      hideArticle(true);
    }

    var closer = document.createElement('div');

    closer.className = 'close';
    closer.setAttribute('role', 'button');
    closer.setAttribute('tabindex', '0');
    closer.textContent = 'Close';

    article.appendChild(closer);

    closer.addEventListener('click', close);
    closer.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        // Space would otherwise scroll the panel behind the dismissal.
        event.preventDefault();
        close();
      }
    });

    // Prevent clicks from inside article from bubbling.
    article.addEventListener('click', function (event) {
      event.stopPropagation();
    });
  });

  // Events.
  // A drag that starts inside the panel and ends outside it -- selecting an
  // email address to copy, say -- fires its click on the nearest element the
  // two ends share, #wrapper in Chrome, so the stopPropagation above never
  // sees it and the panel would close under the selection. Remember where
  // each press landed and leave the panel open for a click that began inside
  // it. Clicking or tapping the backdrop presses and releases on the same
  // element, so that still closes the panel: a tap fires mousedown too, just
  // before its click.
  var pressed = null;

  body.addEventListener('mousedown', function (event) {
    pressed = event.target;
  });

  body.addEventListener('click', function (event) {
    var article = activeArticle();

    // Began inside the panel? Leave it open. A click from the keyboard has no
    // press of its own; requiring its target to contain the press keeps it
    // from being matched to an earlier one.
    if (article && article.contains(pressed) && event.target.contains(pressed))
      return;

    // Article visible? Hide.
    if (body.classList.contains('is-article-visible')) hideArticle(true);
  });

  window.addEventListener('keyup', function (event) {
    // Escape, by name now rather than by the deprecated keyCode 27.
    if (event.key !== 'Escape' && event.key !== 'Esc') return;

    // Article visible? Hide.
    if (body.classList.contains('is-article-visible')) hideArticle(true);
  });

  window.addEventListener('hashchange', function () {
    // Empty hash?
    if (location.hash === '' || location.hash === '#') hideArticle();
    // Otherwise, check for a matching article.
    else if (articleFor(location.hash.substr(1)))
      showArticle(location.hash.substr(1));
  });

  // Scroll restoration.
  // This prevents the page from scrolling back to the top on a hashchange.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  // Initialize.

  // Hide main, articles.
  hide(main);
  articles.forEach(function (article) {
    hide(article);
  });

  // Initial article.
  //
  // Deliberately not deferred to window's load event: that waits on every
  // slideshow image and embed, so someone following a #register link would
  // watch the home page for several seconds before the panel appeared, and
  // never see it at all if one of those requests stalled.
  if (location.hash !== '' && location.hash !== '#') {
    var showInitialArticle = function () {
      showArticle(location.hash.substr(1), true);
    };

    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', showInitialArticle);
    else showInitialArticle();
  }
})();

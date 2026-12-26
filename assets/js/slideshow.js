(function () {
  'use strict';

  var $body = document.querySelector('body');
  var $loadingPage = document.getElementById('loadingPage');

  // Whether the visitor has asked their system for less motion. Read once
  // at startup: the slideshow only ever decides this at the point it would
  // start, so there is nothing later to keep in sync.
  function prefersReducedMotion() {
    return !!(
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  // Slideshow Background.
  (function () {
    // Settings.
    var settings = {
      images: {
        'images/slideshow/1.webp': 'center',
        'images/slideshow/2.webp': 'center',
        'images/slideshow/3.webp': 'center',
        'images/slideshow/4.webp': 'center',
        'images/slideshow/5.webp': 'center',
        'images/slideshow/6.webp': 'center',
        'images/slideshow/7.webp': 'center',
        'images/slideshow/8.webp': 'center',
        'images/slideshow/9.webp': 'center',
        'images/slideshow/10.webp': 'center',
        'images/slideshow/11.webp': 'center',
        'images/slideshow/12.webp': 'center',
        'images/slideshow/13.webp': 'center',
      },
      delay: 5000,
    };

    // Create and setup wrapper first
    var $wrapper = document.createElement('div');
    $wrapper.id = 'bg';
    $body.appendChild($wrapper);

    // Preload images and track loading
    var sources = Object.keys(settings.images);
    var $bgs = [];
    var revealed = false;
    var started = false;
    var standInTickId = 0; // see startSlideshow()
    // How far ahead of the rotation to fetch, and how far it has got. One
    // backdrop is on screen and the next is wanted in five seconds, so two in
    // hand absorbs a slow response without running away.
    var lead = 2;
    var requested = 1; // sources[0] is requested at the bottom of this block
    var shown = 0;
    // Requests that ended in an error. They never join $bgs, so counting them
    // as in hand would spend the lead on images that are not coming: two such
    // failures, anywhere in the rotation, stopped fetching for the rest of the
    // visit, and if they were among the first three requested the backdrop
    // never moved at all.
    var failed = 0;
    // Open requests that are no longer counted as in hand (never more than
    // one), and every open request, oldest first. A request that never ends
    // -- no image and no error -- would otherwise count as in hand for the
    // whole visit, and when the requests after the first backdrop did that,
    // the rotation had nothing to move on to, and moving on is the only thing
    // that asks for more: the backdrop stayed on the first photograph. When
    // image 1 and the two after it did that, there was no rotation at all,
    // and the page kept its plain background. See askPastStall().
    var stalled = 0;
    var waiting = [];
    // When the fetching last showed any sign of life: a request going out, an
    // image arriving or a request failing.
    var lastActivity = 0;
    // How long it has to be quiet, with the rotation stuck, before one more
    // image is asked for. Images 2 and 3 are about 60 KB each and come down
    // together, so the first of them is complete once about 120 KB has
    // arrived, which twelve seconds allows for at 80 kbit/s. The check runs
    // every five seconds (see askPastStall()), so the wait is 12 to 17
    // seconds.
    // On a slower connection an image that is only slow can be taken for a
    // lost one; askPastStall() keeps what that costs to a single image, and
    // to none where the connection is known to be that slow.
    var quietLimit = 12000;
    // Safari and Firefox give no estimate of the connection, so there it is
    // judged by how long the page took to arrive: from the first byte of the
    // page itself, so that a slow server, DNS lookup or redirect does not
    // count, until this script runs. In that time about 143 KB comes down:
    // the rest of the page, its styles and the scripts before this one,
    // which it waits for, and the fonts, logo and image 1, which share the
    // line with them (140 to 144 KB at every speed from 32 to 256 kbit/s,
    // throttled in Chrome over HTTP/1.1). At 80 kbit/s, the speed the wait
    // above is sized for, that is 14.4 seconds, so a page that took more
    // than 14 is on a connection where images 2 and 3 can outlast the wait.
    // GitHub Pages serves HTTP/2, which can send the styles and scripts
    // ahead of the images, so less may come first (about 100 KB by one
    // estimate); 14 seconds then means nearer 56 kbit/s, which judges fewer
    // connections slow and leaves the rest as they were before this check.
    // If the page comes to load much more ahead of this script, measure it
    // again.
    var pageTook = 0;
    var slowPage = 14000;
    // Inside try, so that nothing here can stop the failsafe below being
    // set: a browser without these timings is not judged at all.
    try {
      var nav = performance.getEntriesByType('navigation')[0];
      var firstByte = nav
        ? nav.responseStart
        : performance.timing.responseStart - performance.timing.navigationStart;
      if (firstByte > 0) pageTook = performance.now() - firstByte;
    } catch (e) {
      pageTook = 0;
    }

    // The loading screen covers the whole page, so it has to come down whatever
    // happens to the images -- a single 404 or a stalled request must not leave
    // visitors looking at a black screen.
    function reveal() {
      if (revealed) return;
      revealed = true;

      window.clearTimeout(revealTimeoutId);
      startSlideshow();

      // Remove loading element completely from DOM
      if ($loadingPage && $loadingPage.parentNode) {
        $loadingPage.parentNode.removeChild($loadingPage);
      }
      $body.classList.remove('is-preload');
    }

    // Two things have to be in place for the page to look right: the first
    // backdrop, and the webfont. Waiting on the whole thirteen-image rotation
    // put several megabytes in front of every visitor, and in practice the
    // failsafe always won that race. Waiting on the font instead costs little
    // and spares the visitor the heading re-wrapping under them a second
    // after the page appears: the fallback is wide enough that the title
    // breaks over three lines instead of two.
    var pendingGates = 2;

    function gateReady() {
      pendingGates--;
      if (pendingGates <= 0) revealAndPrime();
    }

    var revealTimeoutId = window.setTimeout(revealAndPrime, 2500);

    // Asking for the two weights the hero uses, rather than relying on
    // document.fonts.ready alone: ready resolves against whatever is pending
    // at the time, so it can come back immediately if layout has not yet
    // asked for a face. load() starts them itself, which does not depend on
    // that timing. Failure resolves the gate too -- a missing font must never
    // be the reason the overlay stays up.
    if (window.Promise && document.fonts && document.fonts.load) {
      window.Promise.all([
        document.fonts.load('300 1rem "Source Sans Pro"'),
        document.fonts.load('600 1rem "Source Sans Pro"'),
      ])
        .then(gateReady)
        .catch(gateReady);
    } else {
      gateReady();
    }

    function preload(src, onSettled) {
      var img = new Image();
      var $bg = document.createElement('div');
      var request = { stalled: false };
      waiting.push(request);
      lastActivity = Date.now();

      function settle() {
        // Images that arrive after the slideshow started just join the rotation.
        if (revealed) startSlideshow();
        if (onSettled) onSettled();
      }

      // However a request ends, it is no longer open. One that had been
      // counted as stalled leaves that count too: a late image is in hand
      // again, and a late error frees no second place, because its
      // replacement was asked for when it stalled.
      function ended() {
        waiting.splice(waiting.indexOf(request), 1);
        if (request.stalled) stalled--;
        lastActivity = Date.now();
      }

      img.onload = function () {
        ended();
        $bg.style.backgroundImage = 'url("' + src + '")';
        $bg.style.backgroundPosition = settings.images[src];
        $wrapper.appendChild($bg);
        $bgs.push($bg);

        settle();
      };
      img.onerror = function () {
        ended();
        failed++;
        // Replace it now rather than at the next tick: if it was the only
        // other backdrop in hand, the tick has nothing to move on to, and
        // moving on is the only thing that would otherwise ask for more.
        if (revealed && willRotate()) requestAhead();
        settle();
      };
      img.src = src;
    }

    // Whether the rotation is actually going to happen. If it is not, the
    // first backdrop is the only one that will ever be seen, and fetching the
    // other twelve would be pure waste -- which is what used to happen to
    // anyone who had asked their system for less motion.
    function willRotate() {
      return !prefersReducedMotion();
    }

    // Fetched just ahead of the rotation rather than all at once. Thirteen
    // images at five seconds each is over a minute of photography and most
    // visits end long before that, so arriving used to cost the better part of
    // a megabyte of pictures nobody stayed to see. If a fetch does fall behind,
    // $bgs grows more slowly and the rotation cycles what it has, which is what
    // it already did whenever a request stalled.
    function requestAhead() {
      while (
        requested < sources.length &&
        requested - failed - stalled <= shown + lead
      ) {
        // Counted before the request goes out, so that an error handler
        // calling back in here never asks for the same image twice.
        preload(sources[requested++]);
      }
    }

    // Called on each tick at which the rotation has nothing to move on to.
    // Once the fetching has been quiet for quietLimit, the oldest open request
    // stops counting as in hand, which makes room for exactly one more image.
    // The quiet request is left running rather than cancelled: on a slow
    // connection it is far likelier to be slow than lost, and if it does
    // arrive it joins the rotation like any other.
    //
    // Quiet means nothing has gone out, arrived or failed. Bytes still coming
    // in do not count, because an image reports nothing until it is complete,
    // so a slow image looks the same as a lost one, and this holds back so as
    // not to pile downloads onto a slow connection. Only one request is
    // counted as stalled at a time, so this never has more than one extra
    // download in flight; while the stalled request stays open, nothing more
    // is asked for even if the image asked for in its place never arrives
    // (if the stalled one later fails, the slot is free again, and the next
    // quiet spell can ask once more). And there is no extra download at
    // all where the browser says the visitor has asked it to save data, or
    // estimates the connection at under 100 kbit/s: at that speed images 2
    // and 3 take ten seconds or more on their own, so a quiet request is far
    // likelier slow than lost. Browsers that give no estimate are judged by
    // how long the page took to load instead (see slowPage), which says
    // nothing about a connection that slows down after that.
    //
    // It rides on the rotation's own tick, or, until the first backdrop has
    // arrived and there is a rotation, on a stand-in for it with the same
    // five-second beat (see startSlideshow()). Neither runs under reduced
    // motion, where the first image is the only one fetched. Both skip a
    // hidden tab, so this asks for nothing there, but time spent hidden
    // counts as quiet: the first tick after the visitor comes back can ask
    // for an image. And it only runs while fewer than two backdrops are in
    // hand, so a request that hangs once the rotation is moving keeps its
    // place, and the rotation runs one image ahead instead of two for as long
    // as that request stays open.
    function askPastStall() {
      if (stalled > 0 || requested >= sources.length) return;
      var connection = navigator.connection || {};
      if (connection.saveData) return;
      if (typeof connection.downlink == 'number') {
        if (connection.downlink < 0.1) return;
      } else if (pageTook > slowPage) {
        return;
      }
      if (Date.now() - lastActivity < quietLimit) return;
      for (var i = 0; i < waiting.length; i++) {
        if (!waiting[i].stalled) {
          waiting[i].stalled = true;
          stalled++;
          requestAhead();
          return;
        }
      }
    }

    function revealAndPrime() {
      reveal();
      if (willRotate()) requestAhead();
    }

    if (sources.length > 0) preload(sources[0], gateReady);
    else gateReady();

    function startSlideshow() {
      if (started) return;
      // Nothing loaded (yet)? Bail -- a later settle() will try again.
      if ($bgs.length == 0) {
        // Until then there is no rotation, so no tick, and something has to
        // stand in for it: if image 1 and the two asked for after it all
        // stalled, nothing ever asked for another and the page kept its
        // plain background for the whole visit. This does only what the tick
        // does when it has nothing to move on to, so every limit in
        // askPastStall() holds here too, and it stops as soon as a backdrop
        // arrives and the tick takes over. If all three stay open, the one
        // image asked for in their place is shown as a still backdrop: with
        // only one of them counted as stalled, the other two are still in
        // hand, and nothing more is asked for. So before the first backdrop
        // as many as four requests can be open (the three waited on and the
        // one asked for in their place), where after it there are never
        // more than three. Once every image has been asked for, this has
        // nothing left to do, and stops.
        if (!standInTickId && willRotate()) {
          standInTickId = window.setInterval(function () {
            if (requested >= sources.length) {
              window.clearInterval(standInTickId);
            } else if (!document.hidden) {
              askPastStall();
            }
          }, settings.delay);
        }
        return;
      }
      started = true;
      window.clearInterval(standInTickId);

      var pos = 0;
      var lastPos = 0;

      $bgs[pos].classList.add('visible');
      $bgs[pos].classList.add('top');

      // The first image is showing by now, so returning here leaves a still
      // background rather than an empty one. slideshow.css stops the pan on
      // the same condition.
      if (prefersReducedMotion()) return;

      window.setInterval(function () {
        // Nobody sees the backdrop of a tab that is not showing, and each
        // tick can fetch the next image, so a page left open behind another
        // would download the whole rotation unseen. Skipping the tick pauses
        // both; the rotation carries on from where it was when the tab is
        // looked at again. Nothing changes while the page is on screen.
        if (document.hidden) return;

        // Checked per tick rather than once, since $bgs can still grow if
        // images finish loading after the failsafe started the slideshow.
        if ($bgs.length < 2) {
          askPastStall();
          return;
        }

        lastPos = pos;
        pos++;
        if (pos >= $bgs.length) pos = 0;

        $bgs[lastPos].classList.remove('top');
        $bgs[pos].classList.add('visible');
        $bgs[pos].classList.add('top');

        // Moving on is what earns the next fetch.
        shown = pos;
        requestAhead();

        window.setTimeout(function () {
          $bgs[lastPos].classList.remove('visible');
        }, settings.delay / 2);
      }, settings.delay);
    }
  })();
})();

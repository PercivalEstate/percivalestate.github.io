// The Planning Committee meeting page: play the webcast from any line of the
// transcript, and keep the line being spoken in view.
//
// The transcript is static HTML. Each caption line is a span with its start
// time in data-t, and each speaker's turn has an id of the form "t=SECONDS",
// so a shared link to the start of a turn, such as #t=675, scrolls to the
// right place even without this script. A link to a moment inside a turn,
// such as #t=3264, needs the script, which opens the turn containing it.
//
// The video has preload="none", so the browser fetches nothing from the
// Council's webcasting provider until the visitor plays it. Seeking before
// the video has loaded is held until its metadata arrives, because setting
// currentTime on an element with nothing loaded is not reliable everywhere.
(function () {
  'use strict';

  var video = document.getElementById('meeting-video');
  var transcript = document.getElementById('meeting-transcript');
  if (!video || !transcript) return;

  var lines = Array.prototype.slice.call(transcript.querySelectorAll('span[data-t]'));
  var lineTimes = lines.map(function (el) { return parseFloat(el.getAttribute('data-t')); });
  var turns = Array.prototype.slice.call(transcript.querySelectorAll('.meeting-turn'));
  var turnTimes = turns.map(function (el) { return parseFloat(el.getAttribute('data-s')); });
  var player = document.querySelector('.meeting-player');
  var follow = document.getElementById('meeting-follow');
  var current = -1;
  var currentTurn = -1;
  var pending = null;

  // Index of the last entry starting at or before t.
  function find(times, t) {
    var lo = 0, hi = times.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (times[mid] <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  }

  function seek(t, play) {
    if (video.readyState === 0) {
      pending = t;
    } else {
      video.currentTime = t;
    }
    mark(t);
    if (play) {
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
    }
  }

  video.addEventListener('loadedmetadata', function () {
    if (pending !== null) {
      video.currentTime = pending;
      pending = null;
    }
  });

  // How much of the top of the window the sticky player covers once it has
  // stuck. Its full height even before then: scrolling down to a line is
  // what makes it stick, so a line placed just below where the player is
  // now would end up underneath it.
  // On a wide screen the player has a column of its own and covers nothing.
  function covered() {
    if (!player || getComputedStyle(player).position !== 'sticky') return 0;
    var p = player.getBoundingClientRect();
    var t = transcript.getBoundingClientRect();
    if (p.right <= t.left || p.left >= t.right) return 0;
    return p.height;
  }

  // Tell the browser too, so that its own scrolling to a line (Find, where
  // the browser honours scroll-padding, and #t= links) stops below the
  // player rather than under it.
  function pad() {
    var h = covered();
    document.documentElement.style.scrollPaddingTop = h ? Math.ceil(h + 8) + 'px' : '';
  }
  pad();
  window.addEventListener('resize', pad);

  function reveal(el, always) {
    var top = covered();
    var r = el.getBoundingClientRect();
    var room = window.innerHeight - top;
    if (always || r.top < top + 8 || r.bottom > window.innerHeight - 8) {
      window.scrollBy({ top: r.top - top - room / 4, behavior: always ? 'auto' : 'smooth' });
    }
  }

  function mark(t) {
    var i = find(lineTimes, t + 0.05);
    if (i !== current) {
      if (current >= 0) lines[current].classList.remove('is-now');
      if (i >= 0) lines[i].classList.add('is-now');
      current = i;
    }
    var k = find(turnTimes, t + 0.05);
    if (k !== currentTurn) {
      if (currentTurn >= 0) turns[currentTurn].classList.remove('is-now');
      if (k >= 0) turns[k].classList.add('is-now');
      currentTurn = k;
    }
  }

  video.addEventListener('timeupdate', function () {
    var before = current;
    mark(video.currentTime);
    if (current !== before && current >= 0 && !video.paused && follow && follow.checked) {
      reveal(lines[current], false);
    }
  });

  transcript.addEventListener('click', function (e) {
    var time = e.target.closest('a.meeting-time');
    if (time) {
      e.preventDefault();
      var turn = time.closest('.meeting-turn');
      if (history.replaceState) history.replaceState(null, '', time.getAttribute('href'));
      seek(parseFloat(turn.getAttribute('data-s')), true);
      return;
    }
    var line = e.target.closest('span[data-t]');
    if (line && !(window.getSelection && String(window.getSelection()).length)) {
      seek(parseFloat(line.getAttribute('data-t')), true);
    }
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-rate]'), function (btn, _, all) {
    btn.addEventListener('click', function () {
      video.playbackRate = parseFloat(btn.getAttribute('data-rate'));
      Array.prototype.forEach.call(all, function (b) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
    });
  });

  // A tap on "Follow the video" has Chrome focus its checkbox and then
  // scroll the checkbox clear of the scroll padding that pad() sets. That
  // padding is the player itself, so with the player stuck the page jumped
  // up by 116px to 306px on phones, depending on the screen and on whether
  // the cookie banner was showing. Do the label's job here instead: focus
  // the checkbox without scrolling, and toggle it. Safari never focused it
  // on a tap, and now does, so its box keeps the focus ring after a tap
  // there too. The listener is on the document because one on the label
  // makes Chrome show screen readers the label as well as the checkbox.
  if (follow) {
    document.addEventListener('click', function (e) {
      if (!e.target.closest || !e.target.closest('label[for="meeting-follow"]')) return;
      e.preventDefault();
      follow.focus({ preventScroll: true });
      follow.click();
    });
  }

  // The video has two <source>s: the Council's webcast, then our copy for
  // when the Council takes its webcast down. A failing <source> fires
  // "error" on itself, not on the video, and the browser moves on to the
  // next one by itself; only when the last one fails is there nothing to
  // play.
  function noVideo() {
    var note = document.getElementById('meeting-video-error');
    if (note) note.hidden = false;
    if (player) player.classList.add('no-video');
  }
  var sources = video.querySelectorAll('source');
  if (sources.length) {
    sources[sources.length - 1].addEventListener('error', noVideo);
  } else {
    video.addEventListener('error', noVideo);
  }

  // A link such as #t=678: show the turn containing that moment, and start
  // the video there when it is played.
  function hashTime(hash) {
    var m = /^#t=(\d+(?:\.\d+)?)$/.exec(hash);
    if (!m) return null;
    // A turn's id is its start in whole seconds, and the turn starts a
    // fraction later (t=1676 starts at 1676.32), so look the id up first:
    // searching the times for 1676 would find the turn before.
    var own = document.getElementById('t=' + m[1]);
    if (own && turns.indexOf(own) !== -1) {
      return { t: parseFloat(own.getAttribute('data-s')), turn: own };
    }
    var t = parseFloat(m[1]);
    var k = find(turnTimes, t + 0.05);
    return k >= 0 ? { t: t, turn: turns[k] } : null;
  }

  // Arriving with one: the turn is revealed once the page has laid out.
  var arrival = hashTime(location.hash);
  if (arrival) {
    pending = arrival.t;
    mark(arrival.t);
    // A tap on a time before the page has loaded wins over the arrival.
    window.addEventListener('load', function () { if (arrival) reveal(arrival.turn, true); });
  }

  // A #t= link elsewhere on the page, such as "watch from 54:24" under the
  // votes, plays from there, as the times in the transcript do. Left to the
  // browser it would only change the hash, and the turn it points into has
  // no id of that time to scroll to.
  document.addEventListener('click', function (e) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest('a[href^="#t="]');
    if (!link || transcript.contains(link)) return;
    var at = hashTime(link.getAttribute('href'));
    if (!at) return;
    e.preventDefault();
    arrival = null;
    if (history.replaceState) history.replaceState(null, '', link.getAttribute('href'));
    seek(at.t, true);
    reveal(at.turn, true);
    // Move focus with the view, so Tab carries on from the turn rather than
    // from the link left behind under the votes.
    var time = at.turn.querySelector('a.meeting-time');
    if (time) time.focus({ preventScroll: true });
  });

  // Back, Forward or an edited address: show the turn and move the video
  // there, without starting it if it is stopped.
  window.addEventListener('hashchange', function () {
    var at = hashTime(location.hash);
    if (!at) return;
    arrival = null;
    seek(at.t, false);
    reveal(at.turn, true);
  });
})();

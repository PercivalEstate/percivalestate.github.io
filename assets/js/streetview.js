/* Google Street View in the hall's history.

   Each a.street-view is an ordinary link that opens the view on Google Maps,
   so it works without this script. With it, opening a timeline entry puts
   Google's own embedded view in the place of each link inside. Nothing is
   asked of Google until an entry that has one is opened; the line above the
   timeline and the privacy policy both say so.

   The images are embedded rather than saved as files because Google's
   guidelines allow the first and not the second. */

(function () {
  function embedUrl(link) {
    return (
      'https://www.google.com/maps/embed?pb=!4v1!6m8!1m7!1s' +
      encodeURIComponent(link.dataset.pano) +
      '!2m2!1d51.5261633!2d-0.1017558!3f' +
      link.dataset.heading +
      '!4f' +
      link.dataset.pitch +
      '!5f' +
      link.dataset.zoom
    );
  }

  function showViews(entry) {
    entry.querySelectorAll('a.street-view').forEach(function (link) {
      var frame = document.createElement('iframe');
      frame.className = 'street-view-frame';
      frame.title = link.dataset.title;
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.loading = 'lazy';
      frame.src = embedUrl(link);
      link.replaceWith(frame);
    });
  }

  document.querySelectorAll('.hall-history details').forEach(function (entry) {
    if (!entry.querySelector('a.street-view')) {
      return;
    }
    entry.addEventListener('toggle', function () {
      if (entry.open) {
        showViews(entry);
      }
    });
    if (entry.open) {
      showViews(entry);
    }
  });
})();

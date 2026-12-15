/* Google Street View, on request only.

   Each a.street-view is an ordinary link that opens the view on Google Maps,
   so it works without this script. With it, a click puts Google's own
   embedded view in the link's place instead. Nothing is asked of Google until
   then, for the same reason as in consent.js: a visitor who has not chosen it
   should not have their visit sent there.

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

  document.querySelectorAll('a.street-view').forEach(function (link) {
    link.addEventListener('click', function (event) {
      /* Leave a deliberate "open in a new tab" alone. */
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) {
        return;
      }
      event.preventDefault();

      var frame = document.createElement('iframe');
      frame.className = 'street-view-frame';
      frame.src = embedUrl(link);
      frame.title = link.dataset.title;
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.tabIndex = 0;
      link.replaceWith(frame);
      frame.focus();
    });
  });
})();

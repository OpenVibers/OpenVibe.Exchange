'use strict';
/** "Stop at $X a day": each limit form sends the browser's time zone, so the person's day starts at their own midnight. */
(function () {
    var zone = '';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { zone = ''; }
    if (!zone) return;
    document.querySelectorAll('[data-key-limit] input[name="time_zone"]').forEach(function (input) { input.value = zone; });
}());

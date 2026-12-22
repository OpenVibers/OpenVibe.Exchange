'use strict';
/**
 * Free is said only when AI says it is free now. AI sets an offer's free_now (a free-tier offer whose provider can
 * answer, by its measured status) and the catalog's free_available (some chat model can serve the free allowance).
 * A missing flag is not a yes: an older or partial catalog, or a copy without current availability, makes no free
 * claim, and free_tier alone (the provider's rules, not whether it answers) never does (plan 376).
 */
const freeNow = (o) => Boolean(o && o.free_now === true && o.status !== 'down' && o.status !== 'retired');
// Said only when AI says so: a free-tier offer AI marked not free now. A missing free_now is unknown, not paused.
const freePaused = (o) => Boolean(o && o.free_tier === true && o.free_now === false);
const freeAvailable = (catalog) => Boolean(catalog && catalog.free_available === true);

module.exports = { freeNow, freePaused, freeAvailable };

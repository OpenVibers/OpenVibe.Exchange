'use strict';
/**
 * Billing's own words on whether OpenVibe takes payments now (12-28). Billing serves them on its public
 * GET /api/v1/rates as `payments: { open, title?, message? }` (ops/payments-open.js), and every screen that would sell
 * shows them as they are. Exchange reads only that field, keeps it five minutes, and says nothing about payments when
 * Billing cannot be read: an unknown state is never shown as open or as closed. Nothing here takes or opens a payment.
 */
function createBilling({ config, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    let hit = { at: 0, value: null };
    let inflight = null;
    // A failed or hung read is tried again after a minute, not on every dashboard view (#680).
    let failedAt = -Infinity;
    async function load() {
        try {
            const res = await fetchImpl(`${config.billing.url}/api/v1/rates`, {
                headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(config.billing.timeoutMs),
            });
            const body = res.ok ? await res.json().catch(() => null) : null;
            const p = body && body.payments;
            if (!p || typeof p.open !== 'boolean') throw new Error(`rates: HTTP ${res.status}`);
            const words = (v) => (typeof v === 'string' ? v.trim().slice(0, 400) : '');
            hit = { at: now(), value: p.open ? { open: true } : { open: false, title: words(p.title), message: words(p.message) } };
            failedAt = -Infinity;
        } catch {
            failedAt = now();
            if (hit.value && now() - hit.at > 5 * 60_000) hit = { at: 0, value: null };
        }
        return hit.value;
    }
    /** { open: true } | { open: false, title, message } as Billing says it, or null when it is not known. */
    async function payments() {
        if (hit.value && now() - hit.at < 5 * 60_000) return hit.value;
        if (!inflight && now() - failedAt < 60_000) return hit.value;
        if (!inflight) inflight = load().finally(() => { inflight = null; });
        return inflight;
    }
    return { payments };
}

module.exports = { createBilling };

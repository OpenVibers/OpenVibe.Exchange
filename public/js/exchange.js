/* OpenVibe.Exchange: a sealed chat. The conversation is sealed with the person's Locker (people-locked to them) in
 * this tab; the page only ever receives and sends the envelope. OpenVibe cannot read a sealed chat. */
(function () {
    'use strict';
    var root = document.getElementById('ex-sealed');
    if (!root) return;

    var chatId = root.getAttribute('data-chat') || '';
    var subject = root.getAttribute('data-subject') || '';
    var network = root.getAttribute('data-network') || 'https://openvibe.network';
    window.OpenVibeLockerConfig = window.OpenVibeLockerConfig || { network: network };

    var statusEl = root.querySelector('[data-sealed-status]');
    var turnsEl = root.querySelector('[data-sealed-turns]');
    var form = root.querySelector('[data-sealed-form]');
    var textarea = form && form.querySelector('textarea[name="text"]');
    var modelSel = form && form.querySelector('select[name="model"]');
    var strictBox = form && form.querySelector('input[name="strict_privacy"]');
    var msg = form && form.querySelector('[data-sealed-msg]');

    var state = { title: '', models: [], messages: [] };
    var publicKey = null;

    function say(text, bad) {
        if (!msg) return;
        msg.textContent = text || '';
        msg.className = bad ? 'ovk-msg is-error' : 'ovk-msg';
    }
    function encode(text) { return new TextEncoder().encode(text); }
    function decode(bytes) { return new TextDecoder().decode(bytes); }
    function b64(bytes) {
        var s = '';
        for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }
    function unb64(text) {
        var raw = atob(String(text || ''));
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    }

    /** The person's own public key, after the Locker is unlocked here (the unlock sheet when it is not). */
    async function ready() {
        if (!window.OVLocker) throw new Error('The Locker could not load. Reload the page.');
        var st = await window.OVLocker.ensure();
        if (!st || !st.unlocked) throw new Error('Unlock your Locker to use a sealed chat.');
        if (!publicKey) {
            var keys = await window.OVLocker.publicKeys();
            publicKey = keys && keys.ecdh;
        }
        if (!publicKey) throw new Error('Your Locker has no public key yet.');
    }

    /** The whole conversation, sealed for this person in this tab: only bytes leave the page. */
    async function sealNow() {
        var out = await window.OVLocker.seal(encode(JSON.stringify(state)), { lock: 'people', keys: [{ subject: subject, publicKey: publicKey }] });
        return b64(out.bytes);
    }

    function node(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function pair(dl, k, v) { dl.appendChild(node('dt', null, k)); dl.appendChild(node('dd', null, v)); }
    // Where the label is Anonymized, the answering company's own sentence (server/ai.js answerSays); a turn sealed
    // before it was read, or with none, says so.
    function privacyText(label, says) {
        if (label === 'private') return 'Private · keeps nothing, trains on nothing';
        if (label === 'community') return 'Community · a person’s machine sees the prompt';
        if (label === 'anonymized') return typeof says === 'string' && says.trim() ? says.trim().slice(0, 400) : 'What it does with what you send: not read yet';
        return '—';
    }

    function render() {
        if (!turnsEl) return;
        turnsEl.replaceChildren();
        var title = root.querySelector('[data-sealed-title]');
        if (title) {
            title.textContent = state.title || 'A sealed chat';
            title.hidden = !state.title;
        }
        if (state.title) document.title = state.title + ' · OpenVibe.Exchange';
        for (var i = 0; i < state.messages.length; i++) {
            var m = state.messages[i];
            if (m.role === 'system') continue;
            var turn = node('article', 'ex-turn ex-turn--' + m.role);
            turn.appendChild(node('p', 'ex-turn-who', m.role === 'user' ? 'You' : (m.model || 'The model')));
            turn.appendChild(node('div', 'ex-turn-text', m.content || ''));
            var meta = m.meta;
            if (meta && (meta.privacy || meta.provider || meta.cost_usd != null)) {
                var d = node('details', 'ex-receipt');
                d.appendChild(node('summary', null, 'Receipt'));
                var dl = node('dl', null);
                pair(dl, 'Offer', meta.provider ? String(meta.provider) : '—');
                pair(dl, 'Privacy', privacyText(meta.privacy, meta.company_says));
                if (meta.preset) pair(dl, 'Preset', String(meta.preset));
                pair(dl, 'Cost', meta.cost_usd == null ? '—' : '$' + Number(meta.cost_usd).toFixed(6));
                if (meta.latency_ms != null) pair(dl, 'Latency', Number(meta.latency_ms).toLocaleString('en-US') + ' ms');
                d.appendChild(dl);
                turn.appendChild(d);
            }
            turnsEl.appendChild(turn);
        }
        turnsEl.scrollTop = turnsEl.scrollHeight;
    }

    async function openExisting() {
        var res = await fetch('/chat/' + encodeURIComponent(chatId) + '/sealed', { headers: { accept: 'application/json' } });
        if (!res.ok) throw new Error('This sealed chat could not be read.');
        var body = await res.json();
        if (!body.envelope) throw new Error('This sealed chat has no envelope yet.');
        if (strictBox) strictBox.checked = body.strict_privacy !== false;
        await window.OVLocker.open(statusEl, {
            bytes: unb64(body.envelope),
            title: 'A sealed chat',
            onOpen: function (plain) {
                var parsed = JSON.parse(decode(plain));
                state = {
                    title: parsed.title || '',
                    models: Array.isArray(parsed.models) ? parsed.models : [],
                    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
                };
                statusEl.hidden = true;
                render();
            },
        });
    }

    async function save() {
        var envelope = await sealNow();
        var res = await fetch('/chat/' + encodeURIComponent(chatId) + '/sealed', {
            method: 'PUT', headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ envelope: envelope }),
        });
        if (!res.ok) throw new Error('The sealed chat was not saved.');
    }

    async function send(event) {
        event.preventDefault();
        var text = String((textarea && textarea.value) || '').trim();
        if (!text) return say('Write something to send.', true);
        var model = modelSel && modelSel.value;
        if (!model) return say('Pick a model first.', true);
        var strict = Boolean(strictBox && strictBox.checked);
        say('Sealing the turn on this device…');
        try {
            await ready();
        } catch (err) { return say(err.message, true); }
        if (!state.title) state.title = text.replace(/\s+/g, ' ').slice(0, 60);
        state.messages.push({ role: 'user', content: text });
        if (state.models.indexOf(model) === -1) state.models.push(model);
        render();
        if (textarea) textarea.value = '';
        try {
            // The chat is made here, with the first envelope: the server never sees a turn before it is sealed.
            if (!chatId) {
                var made = await fetch('/chat/sealed/new', {
                    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
                    body: JSON.stringify({ envelope: await sealNow() }),
                });
                var created = await made.json().catch(function () { return {}; });
                if (!made.ok || !created.id) throw new Error(created.error || 'The sealed chat was not created.');
                chatId = created.id;
                root.setAttribute('data-chat', chatId);
                if (window.history && window.history.replaceState) window.history.replaceState(null, '', created.url || ('/chat/' + chatId));
            }
            say('Sending the turn…');
            var res = await fetch('/chat/' + encodeURIComponent(chatId) + '/sealed/send', {
                method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: state.messages.map(function (m) { return { role: m.role, content: m.content }; }),
                    strict_privacy: strict,
                }),
            });
            var body = await res.json().catch(function () { return {}; });
            if (!res.ok || !body.answer) throw new Error(body.error || 'The model did not answer.');
            var a = body.answer;
            state.messages.push({
                role: 'assistant', content: a.content, model: model,
                meta: { provider: a.provider, privacy: a.privacy, company_says: a.company_says || null, preset: a.preset, cost_usd: a.cost_usd, latency_ms: a.latency_ms },
            });
            await save();
            render();
            say('Sealed and saved on this device.');
        } catch (err) {
            state.messages.push({ role: 'assistant', content: '[No answer] ' + (err.message || 'The model did not answer.'), model: model });
            try { if (chatId) await save(); } catch (e) { /* the page says so below */ }
            render();
            say(err.message || 'The model did not answer.', true);
        }
    }

    async function start() {
        if (statusEl) statusEl.textContent = 'Opening your Locker…';
        try {
            await ready();
            if (chatId) await openExisting();
            else if (statusEl) {
                statusEl.textContent = 'Your Locker is open. The first message makes the chat, sealed before it leaves this page.';
                statusEl.classList.add('is-ready');
            }
            if (form) form.hidden = false;
            if (textarea) textarea.focus();
        } catch (err) {
            if (statusEl) statusEl.textContent = err.message || 'The Locker could not start.';
            var retry = node('button', 'ovk-btn ovk-btn--quiet', 'Try again');
            retry.type = 'button';
            retry.addEventListener('click', function () { retry.remove(); start(); });
            if (statusEl && statusEl.parentNode) statusEl.parentNode.insertBefore(retry, statusEl.nextSibling);
        }
    }

    if (form) form.addEventListener('submit', send);
    start();
})();

/* Every page: a search or a deep dive says it is working (its own scope: the sealed chat above returns early on
 * other pages). */
(function () {
    'use strict';
    // 11-15 (the owner: "It's specifically the search and deep dive which lags / freezes"): a search or a deep dive
    // waits on AI for seconds. The form says it is working the moment it is sent (the OpenVibe mark on its button, a
    // line under it), cannot be sent twice, and after a few seconds says why it is still going.
    const WORKING = [
        [/^\/search$/, 'Searching…', 'Still searching: some engines are slow. It stops after 15 seconds with what it has.'],
        [/^\/deep-dive$/, 'Starting the deep dive: planning the research…', 'Still starting: it plans what to look at first.'],
        [/^\/deep-dive\/[^/]+\/sites$/, 'Saving the sites…', 'Still saving.'],
        [/^\/deep-dive\/[^/]+\/cancel$/, 'Cancelling…', 'Still cancelling.'],
    ];
    document.addEventListener('submit', (e) => {
        const f = e.target;
        if (!(f instanceof HTMLFormElement) || e.defaultPrevented) return;
        let path = '';
        try { path = new URL(f.action, location.href).pathname; } catch { return; }
        const how = WORKING.find(([re]) => re.test(path));
        if (!how) return;
        if (f.dataset.sending === '1') { e.preventDefault(); return; }
        f.dataset.sending = '1';
        f.setAttribute('aria-busy', 'true');
        const btn = e.submitter || f.querySelector('button[type=submit], button:not([type])');
        if (btn && window.OVMark && typeof window.OVMark.busy === 'function') { try { window.OVMark.busy(btn); } catch { /* the line below says it */ } }
        // A form may name where its line goes (data-working-in): /search's bar rides at the top, the form folds below.
        const slot = (f.dataset.workingIn && document.querySelector(f.dataset.workingIn)) || f;
        let note = slot.querySelector(':scope > .ex-working');
        if (!note) { note = document.createElement('p'); note.className = 'ex-working'; note.setAttribute('role', 'status'); slot.append(note); }
        note.textContent = how[1];
        setTimeout(() => { if (f.isConnected && f.dataset.sending === '1') note.textContent = how[2]; }, 6000);
    }, true);
    // Back from the browser's cache, a form is ready again.
    window.addEventListener('pageshow', () => document.querySelectorAll('form[data-sending]').forEach((f) => {
        delete f.dataset.sending; f.removeAttribute('aria-busy');
        const slot = (f.dataset.workingIn && document.querySelector(f.dataset.workingIn)) || f;
        const n = slot.querySelector(':scope > .ex-working'); if (n) n.remove();
    }));
})();

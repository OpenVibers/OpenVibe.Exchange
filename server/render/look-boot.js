'use strict';

/**
 * Exchange's look before the first paint: openvibe-shared/look-boot's script, narrowed to what Exchange trusts.
 *
 * It paints what theme-loader.js last painted here (localStorage ov_paint), or the look a link from another OpenVibe
 * site carried (?ov_look=), before any stylesheet. The shared script (4.528.0) trusts any `openvibe.<anything>` referrer
 * (openvibe.ai is not an OpenVibe site), sets any `data-ov-*` attribute a link names (data-ov-service among them, which
 * theme-loader.js reads to ask for this site's look), and paints a carried look even when this browser chose a newer
 * one here, which theme-loader.js then refuses (its adoptLook freshness check). Here:
 *   - a carried look counts only from a site in OpenVibe's catalogue (openvibe-shared/crawl-sites.json) or a subdomain
 *     of one; from anywhere else ?ov_look= is taken off the address before theme-loader.js can adopt it;
 *   - only the paint attributes theme-loader.js itself records (PAINT_ATTRS) are set;
 *   - each stamp is compared as theme-loader.js's adoptLook compares it, separately (ta against ov_theme.at, da
 *     against ov_display.at): the first paint takes the theme half from whichever theme stamp is newer and the
 *     display half from whichever display stamp is newer, so it is already the look theme-loader.js settles on
 *     instead of a saved paint it replaces a moment later (the page flashing twice);
 *   - that merged record replaces the link's own paint record in ?ov_look=, so Shared's theme-first.js, which runs after
 *     this in <head> and repaints from the link, ends the synchronous head on the same look (a theme from the link with
 *     the text scale chosen here stays 1.12 throughout, not 1.25 until theme-loader.js restores it);
 *   - when the display chosen here wins but the saved paint is missing or older than it (theme-loader.js writes
 *     ov_display at once and ov_paint only after, deferred), the display half is read from ov_display itself, as
 *     theme-loader.js's applyDisplay paints it, not from that old paint or the link's losing display.
 * The token order (KEYS) and the colour rule are the shared module's, so the two cannot drift.
 */
const fs = require('fs');
const path = require('path');
const { KEYS } = require('openvibe-shared/look-boot');

const SHARED_DIR = path.dirname(require.resolve('openvibe-shared/look-boot'));

/** The OpenVibe sites' hostnames, from the catalogue every site's footer and llms.txt list. */
const HOSTS = [...new Set(JSON.parse(fs.readFileSync(path.join(SHARED_DIR, 'crawl-sites.json'), 'utf8')).sites
    .map((site) => { try { return new URL(site.url).hostname.toLowerCase(); } catch { return ''; } })
    .filter(Boolean))];

/** The attributes a paint record may set on <html>: theme-loader.js's own PAINT_ATTRS (4.528.0), nothing else. */
const ATTRS = ['data-theme', 'data-theme-mode', 'data-ov-season', 'data-ov-season-mark', 'data-ov-motion', 'data-ov-text',
    'data-ov-contrast', 'data-ov-font', 'data-ov-colors', 'data-ov-oled', 'data-ov-icons', 'data-ov-window', 'data-ov-data'];

const SAFE = /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\)|[0-9.,\s]+|light|dark|(-?[0-9.]+(px)?\s+){2,4}rgba?\([0-9.,\s%]+\))$/i;

/**
 * The display settings whose <html> attribute theme-loader.js's applyDisplay sets (4.598.0): each setting's values as
 * DISPLAY_OPTS lists them, the default (no attribute) first. Text sets data-ov-text and --ov-text-scale; motion on Auto
 * sets none (theme-first.js asks the device itself, as theme-loader.js does).
 */
const DISPLAY = { motion: ['auto', 'full', 'reduced', 'off'], text: ['100', '112', '125'], contrast: ['normal', 'more'], font: ['default', 'readable'],
    colors: ['default', 'cb-safe'], oled: ['off', 'on'], icons: ['auto', 'line', 'solid'], window: ['glass', 'solid', 'outline'], data: ['auto', 'full', 'saver'] };

const BOOT = `(function(){try{var d=document.documentElement,K=${JSON.stringify(KEYS)},H=${JSON.stringify(HOSTS)},N=${JSON.stringify(ATTRS)},Y=${JSON.stringify(DISPLAY)},ok=${SAFE},P=null,m=/[?&]ov_look=([^&#]+)/.exec(location.search);`
    // Who sent the visitor: a catalogued OpenVibe host or a subdomain of one. Anything else loses ?ov_look= at once.
    + `if(m){var f='',t=false;try{f=document.referrer?new URL(document.referrer).hostname.toLowerCase():''}catch(e){}`
    + `for(var i=0;i<H.length;i++)if(f===H[i]||(f.length>H[i].length&&f.slice(-H[i].length-1)==='.'+H[i]))t=true;`
    + `if(!t){m=null;try{var u=new URL(location.href);u.searchParams.delete('ov_look');history.replaceState(history.state,'',u.pathname+u.search+u.hash)}catch(e){}}}`
    + `var S=localStorage;`
    // Each stamp as theme-loader.js's adoptLook compares it, separately (ta vs ov_theme.at, da vs ov_display.at,
    // strict >, a stamp from the future read as now): the paint's theme half (colours, theme/season attributes,
    // season end) comes from the newer theme, its display half (the other attributes, text scale) from the newer
    // display, the saved paint here otherwise, and the carried half where nothing was chosen here — so a carried
    // theme newer than the theme here paints at once even when the display here is newer (and vice versa), instead
    // of being refused here and adopted by theme-loader.js a moment later.
    + `if(m&&m[1].length<4000){var L=JSON.parse(atob(decodeURIComponent(m[1]).replace(/-/g,'+').replace(/_/g,'/')));`
    + `if(L&&L.v===1&&L.p){var now=Date.now(),O=null,c=function(n){n=Number(n)||0;return n>now+6e4?now:n},at=function(k){try{var o=JSON.parse(S.getItem(k)||'null');return o&&Number(o.at)>0?Number(o.at):0}catch(e){return 0}};try{O=JSON.parse(S.getItem('ov_paint')||'null')}catch(e){}`
    + `var ta=c(L.ta),da=c(L.da),lt=at('ov_theme'),ld=at('ov_display'),T=ta>lt||(!O&&!lt)?L.p:O,D=da>ld||(!O&&!ld)?L.p:O;`
    // The display here wins but the saved paint is missing or older than it (theme-loader.js writes ov_display at once
    // and the paint only after, deferred): its display half is read from ov_display, as theme-loader.js's applyDisplay
    // paints it, not from the old paint or the link's losing display.
    + `if(!(da>ld)&&(!O||!(Number(O.at)>=ld))){try{var y=JSON.parse(S.getItem('ov_display')||'null');if(y&&typeof y==='object'){var Z={a:{},ts:''};for(var x in Y){var g=String(y[x]);if(Y[x].indexOf(g)>0)Z.a['data-ov-'+x]=g}if(Z.a['data-ov-text'])Z.ts=String(parseInt(Z.a['data-ov-text'],10)/100);D=Z}}catch(e){}}`
    + `if(T&&!D)D=T;if(T&&D){P={k:T.k,a:{},ts:D.ts||'',u:T.u||0};if(T.m)P.m=T.m;if(T.o)P.o=T.o;if(T.f===0&&D.f===0)P.f=0;for(var q=0;q<N.length;q++){var v=(q<4?T:D).a||{};if(typeof v[N[q]]==='string')P.a[N[q]]=v[N[q]]}`
    // Shared's theme-first.js runs after this in <head> and repaints from the link's own paint record (?ov_look=), which
    // would end the synchronous head on the carried look again. The link's record becomes this one, so theme-first.js
    // paints the same look; its display settings (d) go when theme-loader.js will not adopt them (da not newer), so
    // theme-first.js reads this browser's own, as theme-loader.js does. What theme-loader.js adopts is unchanged: the
    // stamps, ids and display are the link's, and p.k is read only for a newer carried theme, which is p's theme half.
    + `try{L.p=P;if(!(da>ld))delete L.d;var w=btoa(JSON.stringify(L)).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');if(w.length<4000){var r=new URL(location.href);history.replaceState(history.state,'',r.pathname+r.search.replace(m[0],m[0].charAt(0)+'ov_look='+w)+r.hash)}}catch(e){}}}}`
    + `if(!P)P=JSON.parse(S.getItem('ov_paint')||'null');if(!P||!P.k||!P.k.length)return;var A=P.a&&typeof P.a==='object'?P.a:{};if(A['data-ov-season']&&P.u&&Date.now()>P.u)return;`
    + `for(var j=0;j<K.length;j++){var v=String(P.k[j]||'');if(v&&ok.test(v))d.style.setProperty(K[j],v)}`
    + `for(var n=0;n<N.length;n++){var a=A[N[n]];if(typeof a==='string'&&/^[a-z0-9-]{1,40}$/.test(a))d.setAttribute(N[n],a)}`
    + `if(/^[0-9.]{1,5}$/.test(P.ts||''))d.style.setProperty('--ov-text-scale',P.ts);if(P.k[0]&&ok.test(P.k[0]))d.style.background=P.k[0];if(P.k[6]&&ok.test(P.k[6]))d.style.color=P.k[6];`
    + `if(A['data-theme-mode']==='light'||A['data-theme-mode']==='dark')d.style.colorScheme=A['data-theme-mode']}catch(e){}})();`;

/** The inline <script> for <head>, before any stylesheet and before theme-loader.js (Exchange's CSP allows inline). */
function tag() {
    return `<script>${BOOT}</script>`;
}

module.exports = { BOOT, tag, KEYS, HOSTS, ATTRS, DISPLAY };

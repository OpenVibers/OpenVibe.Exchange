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
 *   - a carried look paints only when nothing chosen here is newer than it (the same `at` stamps theme-loader.js
 *     compares), and when equal only if this browser has painted nothing here yet.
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

const BOOT = `(function(){try{var d=document.documentElement,K=${JSON.stringify(KEYS)},H=${JSON.stringify(HOSTS)},N=${JSON.stringify(ATTRS)},ok=${SAFE},P=null,m=/[?&]ov_look=([^&#]+)/.exec(location.search);`
    // Who sent the visitor: a catalogued OpenVibe host or a subdomain of one. Anything else loses ?ov_look= at once.
    + `if(m){var f='',t=false;try{f=document.referrer?new URL(document.referrer).hostname.toLowerCase():''}catch(e){}`
    + `for(var i=0;i<H.length;i++)if(f===H[i]||(f.length>H[i].length&&f.slice(-H[i].length-1)==='.'+H[i]))t=true;`
    + `if(!t){m=null;try{var u=new URL(location.href);u.searchParams.delete('ov_look');history.replaceState(history.state,'',u.pathname+u.search+u.hash)}catch(e){}}}`
    + `var S=localStorage;`
    // A carried look paints only when nothing chosen here is newer (theme-loader.js's adoptLook: ta vs ov_theme.at,
    // da vs ov_display.at, a stamp from the future read as now), and when equal only if nothing was painted here.
    + `if(m&&m[1].length<4000){var L=JSON.parse(atob(decodeURIComponent(m[1]).replace(/-/g,'+').replace(/_/g,'/')));`
    + `if(L&&L.v===1&&L.p){var now=Date.now(),c=function(n){n=Number(n)||0;return n>now+6e4?now:n},at=function(k){try{var o=JSON.parse(S.getItem(k)||'null');return o&&Number(o.at)>0?Number(o.at):0}catch(e){return 0}},`
    + `ta=c(L.ta),da=c(L.da),lt=at('ov_theme'),ld=at('ov_display');if(ta>=lt&&da>=ld&&(ta>lt||da>ld||!S.getItem('ov_paint')))P=L.p}}`
    + `if(!P)P=JSON.parse(S.getItem('ov_paint')||'null');if(!P||!P.k||!P.k.length)return;var A=P.a&&typeof P.a==='object'?P.a:{};if(A['data-ov-season']&&P.u&&Date.now()>P.u)return;`
    + `for(var j=0;j<K.length;j++){var v=String(P.k[j]||'');if(v&&ok.test(v))d.style.setProperty(K[j],v)}`
    + `for(var n=0;n<N.length;n++){var a=A[N[n]];if(typeof a==='string'&&/^[a-z0-9-]{1,40}$/.test(a))d.setAttribute(N[n],a)}`
    + `if(/^[0-9.]{1,5}$/.test(P.ts||''))d.style.setProperty('--ov-text-scale',P.ts);if(P.k[0]&&ok.test(P.k[0]))d.style.background=P.k[0];if(P.k[6]&&ok.test(P.k[6]))d.style.color=P.k[6];`
    + `if(A['data-theme-mode']==='light'||A['data-theme-mode']==='dark')d.style.colorScheme=A['data-theme-mode']}catch(e){}})();`;

/** The inline <script> for <head>, before any stylesheet and before theme-loader.js (Exchange's CSP allows inline). */
function tag() {
    return `<script>${BOOT}</script>`;
}

module.exports = { BOOT, tag, KEYS, HOSTS, ATTRS };

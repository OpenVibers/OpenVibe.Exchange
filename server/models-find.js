'use strict';
// One descriptor, GET codec and selection for the public models page and its Markdown twin.
const Find = require('openvibe-shared/ov-find').OpenVibeFind;
const { availableOffer, chatModels, providerLabel } = require('./views/exchange');
const { parseSearch, searchCatalog, listedMatches } = require('./model-search');
const { providerOf } = require('./model-directory');
const { sellable } = require('./offer-rights');
const key = v => String(v ?? '').trim().toLowerCase();
const known = v => v == null || String(v).trim() === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
const modelId = m => m.slug || m.id || m.canonical;
const options = pairs => pairs.map(([value,label]) => ({value,label}));
const caps = [['vision','Vision'],['tools','Tools'],['open_weights','Open weights'],['coder','Code'],['json','JSON']];
const provider = o => {
    // Never expose private machine/operations labels as filter choices.
    if (o.trust === 'community') return { value:'community', label:'A community machine' };
    const label = providerLabel(o);
    // `named`: the offer supplied its display spelling; a label that is only the provider id yields to it.
    return { value:label === 'OpenVibe' ? 'openvibe' : key(o.provider || label), label, named:label === 'OpenVibe' || String(o.provider_name || '').trim() !== '' };
};
const registryProvider = m => { const p=providerOf(m); return { value:key(m.provider || p.name), label:p.name, named:p.named }; };
function specFor(live, missing, query) {
    const providers = new Map(), makers = new Map();
    // The first supplied spelling wins over any id-only fallback, in either order; an id-only label is kept only alone.
    const add = (map, value, label, named = true) => { const had=map.get(value); if(value && label && (!had || named && !had.named)) map.set(value, { value, label, named }); };
    // A provider is a choice only where OpenVibe may sell its offer (server/offer-rights.js): a search never matches an unsold one.
    for (const m of live) { for(const o of m.offers || []) if(availableOffer(o)&&sellable(o)){const p=provider(o);add(providers,p.value,p.label,p.named);}
        add(makers,key(m.family),m.family); }
    for (const m of missing) { const p=registryProvider(m);add(providers,p.value,p.label,p.named);add(makers,key(m.family),m.family); }
    // Keep an unmatched bookmarked choice visible and selected, rather than widening it to all providers.
    const requested = name => (Array.isArray(query[name]) ? query[name] : [query[name]]).flatMap(v=>String(v||'').split(',')).map(key).filter(Boolean);
    for(const p of requested('provider')) if(!providers.has(p)) {
        const match=[...providers.values()].find(o=>key(o.label)===p); if(!match)add(providers,p,'Unlisted provider');
    }
    const maker = key(query.maker || query.family); if(maker && !makers.has(maker)) add(makers,maker,'Unlisted maker');
    const sorted = map => [...map.values()].map(({value,label})=>({value,label})).sort((a,b)=>a.label.localeCompare(b.label,'en',{sensitivity:'base'}));
    return { action:'/models', label:'Search models', placeholder:'Find models', resultLabel:'models', storageKey:'exchange-models-find',
        visibleFields:7, history:false, fields:[
            {id:'provider',label:'Provider',kind:'many',icon:'globe',options:sorted(providers)},
            {id:'price_range',label:'Price',kind:'range',minName:'min_price',maxName:'max_price',min:0,max:1000000,step:0.00001,unit:'$',icon:'coin',hint:'Output per million tokens; unknown prices do not match a price limit.'},
            {id:'context',label:'Context',kind:'choice',icon:'file',options:options([['32k','32K+ context'],['128k','128K+ context'],['256k','256K+ context'],['1m','1M+ context']])},
            {id:'capability',label:'Can do',kind:'many',icon:'spark',options:options(caps)},
            {id:'max_speed_ms',label:'Speed',kind:'max',min:0,max:1000000,step:.001,unit:'ms',icon:'clock',hint:'Measured median response time; unknown speed does not match a limit.'},
            {id:'status',label:'Available',kind:'choice',icon:'check',options:options([['all','All models'],['available','Callable now'],['unavailable','Not callable now'],['preview','Preview'],['spotted','Spotted'],['retired','Retired']])},
            {id:'sort',label:'Sort',kind:'sort',icon:'sort',options:options([['price','Cheapest'],['speed','Fastest'],['context','Longest context'],['name','Name'],['quality','Quality']])},
            {id:'maker',label:'Maker',kind:'choice',more:true,options:sorted(makers)},
            {id:'price',label:'Price preset',kind:'choice',more:true,options:options([['free','Free (input and output)'],['low','Under $1/M blended']])},
            {id:'gpu',label:'On our GPUs',kind:'switch',more:true},{id:'uncensored',label:'Uncensored 18+',kind:'switch',more:true},
            {id:'rating_kind',label:'Benchmark',kind:'text',more:true},
        ] };
}
function queryParams(query,spec) {
    const p = new URLSearchParams();
    for (const [n,v] of Object.entries(query)) if(typeof v==='string'||Array.isArray(v)) for(const x of Array.isArray(v)?v:[v]) if(typeof x==='string'&&x) p.append(n,x);
    // Native multi-selects and enhanced comma-separated values have identical semantics.
    const getMany = n => p.getAll(n).flatMap(v=>v.split(',')).map(key).filter(Boolean);
    const providerOptions=spec.fields[0].options;
    const providers=getMany('provider').map(v=>providerOptions.find(o=>o.value===v||key(o.label)===v)?.value||v);
    p.delete('provider');providers.forEach(v=>p.append('provider',v));
    const capabilities=getMany('capability'); if(query.weights) capabilities.push('open_weights');
    if(capabilities.some(v=>!caps.some(([k])=>k===v))) throw new RangeError('Invalid capability.');
    p.delete('capability');capabilities.forEach(v=>p.append('capability',v));
    const maker=key(query.maker||query.family);if(maker)p.set('maker',maker);
    for(const n of ['context','status','sort','price'])if(p.has(n))p.set(n,key(p.get(n)));
    // Keep the existing range/benchmark validation (including 400 for bad filters) for every HTML/Markdown GET.
    parseSearch({...query,capability:'',provider:''});
    for(const n of ['min_price','max_price','max_speed_ms']) if(p.has(n)&&known(p.get(n))===null)throw new RangeError('Invalid numeric filter.');
    if(p.has('min_price')&&p.has('max_price')&&Number(p.get('min_price'))>Number(p.get('max_price')))throw new RangeError('Minimum price must not exceed maximum price.');
    if(p.has('q'))p.set('q',p.get('q').slice(0,200));
    const values=Find.read(spec,p);for(const n of ['min_price','max_price','max_speed_ms'])if(p.has(n)&&!(n==='max_speed_ms'?values.max_speed_ms!==undefined:values.price_range?.[n==='min_price'?'min':'max']!==undefined))throw new RangeError('Invalid numeric filter.');
    return values;
}
const context = m => known(m.context ?? m.context_window);
const contextMin = { '32k':32000,'128k':128000,'256k':256000,'1m':1000000 };
function hasCap(m,c) {
    if(c==='open_weights')return m.open_weights===true || m.capabilities?.open_weights===true;
    if(c==='coder')return !!(m.capabilities?.coder||m.capabilities?.code||m.capabilities?.coding||/cod(e|er|ing)/i.test(`${m.name} ${modelId(m)}`));
    return m.capabilities?.[c]===true || (m.modalities||[]).some(v=>key(v)===c);
}
function priceMatches(p,v) {
    const input=known(p?.in),out=known(p?.out),range=v.price_range||{};
    if(range.min!=null&&(out==null||out<range.min)||range.max!=null&&(out==null||out>range.max))return false;
    if(v.price==='free'&&(input!==0||out!==0))return false;
    if(v.price==='low'&&(input==null||out==null||input+out>2))return false;
    return true;
}
function modelMatches(m,v) {
    return (!v.maker||key(m.family)===v.maker)&&(!v.context||((context(m)??-1)>=contextMin[v.context]))&&(!v.capability||v.capability.every(c=>hasCap(m,c)))&&(!v.uncensored||m.uncensored===true);
}
const order = (v,getPrice,getSpeed) => (a,b) => {
    const name=String(a.name||modelId(a)).localeCompare(String(b.name||modelId(b)),'en',{numeric:true,sensitivity:'base'});
    if(v.sort==='price')return (getPrice(a)??Infinity)-(getPrice(b)??Infinity)||name;
    if(v.sort==='speed')return (getSpeed(a)??Infinity)-(getSpeed(b)??Infinity)||name;
    if(v.sort==='context')return (context(b)??-1)-(context(a)??-1)||name;
    return name;
};
function selection(catalog,directory,query={},ratings=[]) {
    const models=chatModels(catalog), callableIds=new Set(models.filter(m=>(m.offers||[]).some(availableOffer)).map(modelId));
    const registry=Array.isArray(directory?.models)?directory.models:[];
    const missing=registry.filter(m=>!callableIds.has(modelId(m)));
    const seen=new Set(registry.map(modelId));
    for(const m of models)if(!callableIds.has(modelId(m))&&!seen.has(modelId(m)))missing.push({...m,id:modelId(m),provider:String(modelId(m)).split('/')[0],status:'available',routing_enabled:false,context_window:m.context,price:{}});
    const spec=specFor(models,missing,query),v=queryParams(query,spec);
    const q=v.q||'';
    const params=parseSearch({q,rating_kind:v.rating_kind,sort:v.sort,min_price:v.price_range?.min,max_price:v.price_range?.max,max_speed_ms:v.max_speed_ms});
    const narrowed=models.filter(m=>modelMatches(m,v)).map(m=>({...m,offers:(m.offers||[]).filter(o=>availableOffer(o)&&(!v.provider||v.provider.includes(provider(o).value))&&priceMatches(o.price,v)&&(params.maxPrice==null||(known(o.price?.out)??Infinity)<=params.maxPrice)&&(!v.gpu||o.on_our_gpus===true)&&(v.max_speed_ms==null||(known(o.speed?.p50_ms)??Infinity)<=v.max_speed_ms))}));
    const results=searchCatalog({...catalog,models:narrowed},ratings,params);
    const byId=new Map(narrowed.map(m=>[modelId(m),m]));
    const searchMeta=new Map();
    let up=results.map(r=>{
        const m=byId.get(r.model);const offers=m.offers.filter(sellable);
        // Sort by the measured offer that is actually shown; never quote a down, out-of-filter or unsold offer.
        const chosen=[...offers].sort((a,b)=>v.sort==='speed'||params.intent.fast?(known(a.speed?.p50_ms)??Infinity)-(known(b.speed?.p50_ms)??Infinity):(known(a.price?.out)??Infinity)-(known(b.price?.out)??Infinity))[0];
        searchMeta.set(r.model,{...r,offer:chosen,provider:spec.fields[0].options.find(p=>p.value===provider(chosen).value)?.label||provider(chosen).label,price:chosen.price||null,speed:chosen.speed||null,uptime:known(chosen.uptime)});return m;
    });
    // Listed, never sold (plan 398): a model up now with no offer OpenVibe may sell is still listed by what it is, with no
    // price and no Try in Chat (views/platform.js says "Not sold here"). It is its own list, never counted as callable
    // now; a search finds it by the same words as a sold model (model-search.js listedMatches), and a provider, price,
    // speed or GPU filter never matches it.
    const shownIds=new Set(results.map(r=>r.model));
    const offerFilter=Boolean(v.provider?.length)||v.gpu||v.max_speed_ms!=null||!priceMatches({},v);
    let listed=offerFilter?[]:models.filter(m=>!shownIds.has(modelId(m))&&callableIds.has(modelId(m))&&!(m.offers||[]).some(o=>availableOffer(o)&&sellable(o))&&modelMatches(m,v)&&listedMatches(m,params));
    if(v.sort&&v.sort!=='quality')up.sort(order(v,m=>known(searchMeta.get(modelId(m))?.price?.out),m=>known(searchMeta.get(modelId(m))?.speed?.p50_ms)));
    let down=missing.filter(m=>modelMatches(m,v)&&(!v.provider||v.provider.includes(registryProvider(m).value))&&!v.gpu&&v.max_speed_ms==null&&priceMatches({in:m.price?.input_per_million,out:m.price?.output_per_million},v)&&(!q||`${m.name} ${modelId(m)} ${m.family||''} ${registryProvider(m).label}`.toLowerCase().includes(q.toLowerCase())));
    // "Callable now" is what can be called here, so a listed model is not; "Not callable now" includes it.
    if(v.status==='available'){down=[];listed=[];}else if(v.status&&v.status!=='all'){up=[];if(v.status!=='unavailable'){down=down.filter(m=>m.status===v.status);listed=[];}}
    if(v.sort&&v.sort!=='quality')listed.sort(order(v,()=>null,()=>null));
    if(v.sort)down.sort(order(v,m=>known(m.price?.output_per_million),()=>null));
    return {spec,values:v,up,listed,down,searchMeta,count:up.length+listed.length+down.length};
}
module.exports={selection,Find};

const Lexicon = (() => {
  const languages = {tr:'Turkish',en:'English'};
  const codes = {
    ar:'Arapça',fa:'Farsça',fr:'Fransızca',it:'İtalyanca',ota:'Osmanlı Türkçesi',
    el:'Yunanca',grc:'Eski Yunanca',en:'İngilizce',tr:'Türkçe',de:'Almanca',
    la:'Latince',ja:'Japonca',es:'İspanyolca',non:'Eski Norsça',fro:'Eski Fransızca',
    frm:'Orta Fransızca',enm:'Orta İngilizce',ang:'Eski İngilizce',xno:'Anglo-Norman',
    nl:'Felemenkçe',ru:'Rusça',pt:'Portekizce',cs:'Çekçe',sa:'Sanskritçe',
    'trk-pro':'Ön Türkçe','trk-oat':'Eski Anadolu Türkçesi',otk:'Eski Türkçe',
    'gem-pro':'Ön Cermence','ine-pro':'Proto Hint-Avrupa dili',mul:'Diller arası'
  };
  const buckets = {
    tr:['Arabic','Persian','French','Italian','Ottoman Turkish','Greek','English','German','Russian'],
    en:['French','Latin','Ancient Greek','Italian','Arabic','Japanese','German','Spanish','Old Norse','Dutch','Portuguese']
  };
  const key = word => word.normalize('NFKC').replaceAll('İ','i').toLowerCase();
  const wordPattern = /^\p{L}[\p{L}\p{M}'’-]{1,29}$/u;
  const plainTerm = /^[\p{L}\p{M}*\d’' .·-]{1,50}$/u;
  const formsOnly = /\{\{(?:infl of|inflection of|plural of|alternative form of|verb form of|past of|en-past of)\|/i;
  const relation = /^(?::(?:bor|lbor|obor|slbor|inh|der)|<<|<)$/;
  function origin(section, lang) {
    const parts = section.split(/^={3,}\s*Etymology(?: \d+)?\s*={3,}\s*$/m).slice(1);
    if (parts.length !== 1) return [];
    const text = parts[0].split(/^={3,}[^=]+={3,}\s*$/m)[0]
      .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>|<ref\b[^>]*\/>/gi,'').replace(/<!--[^]*?-->/g,'').trim();
    if (/\b(?:probably|possibly|uncertain|unclear|perhaps|alternatively|unknown)\b/i.test(text)) return [];
    const chain = [];
    let previousEnd = 0;
    for (const match of text.matchAll(/\{\{(ety|bor\+?|inh\+?|der\+?|lbor|obor|slbor)\|([^{}\n]+)\}\}/g)) {
      const [kind, raw] = [match[1],match[2]];
      const fields = raw.split('|');
      if (fields[0] !== lang) continue;
      if (chain.length && !/^\s*,\s*(?:(?:itself|ultimately|which is)\s+)?(?:(?:borrowed|derived|inherited)\s+)?from\s*$/i.test(text.slice(previousEnd, match.index))) break;
      previousEnd = match.index + match[0].length;
      if (kind !== 'ety') {
        if (!chain.length && kind.startsWith('der') && !/^(?:From|Via)\b/.test(text)) break;
        const term = fields[2]?.split('<')[0]?.trim();
        if (!codes[fields[1]] || !term || !plainTerm.test(term)) break;
        chain.push([fields[1],term]);
        continue;
      }
      for (let i=1; i+1<fields.length; i+=2) {
        if (!relation.test(fields[i])) break;
        const [,code,term] = /^([a-z-]+):([^<]+)(?:<.*>)?$/.exec(fields[i+1]) ?? [];
        if (!code || !codes[code] || !plainTerm.test(term)) break;
        chain.push([code,term]);
      }
      break;
    }
    return chain.filter((step,index) => index === 0 || step.join('|') !== chain[index-1].join('|')).slice(0,5);
  }
  function fromPage(page, lang, difficulty) {
    const title = page.title;
    const rev = page.revisions?.[0];
    if (!rev || !wordPattern.test(title) || title !== title.toLocaleLowerCase(lang)) return null;
    const raw = rev.slots?.main?.content ?? '';
    const headings = raw.split(/^==([^=\n]+)==[ \t]*\r?$/m);
    const index = headings.indexOf(languages[lang]);
    const section = index < 1 ? '' : headings[index+1];
    if (!section || formsOnly.test(section) || /\{\{(?:lb|label)\|[^}]*\|(?:offensive|slur|vulgar)(?:\||\})/i.test(section) || /===+\s*Proper noun\s*===+/.test(section)) return null;
    const chain = origin(section,lang);
    if (!chain.length || chain[0][0] === lang || chain[0][0] === 'mul') return null;
    const gloss = (section.match(/^# +([^\n]+)/m)?.[1] ?? '')
      .replace(/\{\{(?:lb|label)\|[^{}]+\}\}\s*/g,'')
      .replace(/\[\[(?:[^\[\]|]+\|)?([^\[\]|]+)\]\]/g,'$1')
      .replace(/''+/g,'').trim();
    const dictionary = 'https://en.wiktionary.org/w/index.php?title=' + encodeURIComponent(title) + '&oldid=' + rev.revid + '#' + languages[lang];
    return {id:'wiki-'+lang+'-'+page.pageid,lang,word:title,chain,difficulty,gloss:gloss.length<=145 && !/[{}<>\[\]]/.test(gloss)?gloss:'',sources:[['Wiktionary · CC BY-SA 4.0',dictionary]]};
  }
  async function batch(lang,bucket,continuation = {},signal) {
    const params = new URLSearchParams({
      action:'query',generator:'categorymembers',gcmtitle:'Category:'+languages[lang]+' terms borrowed from '+bucket,
      gcmnamespace:'0',gcmlimit:'24',prop:'revisions',rvslots:'main',rvprop:'content|ids',
      format:'json',formatversion:'2',origin:'*',...continuation
    });
    const response = await fetch('https://en.wiktionary.org/w/api.php?'+params,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
    if (!response.ok) {
      const error=new Error('Sözlük HTTP '+response.status);
      if (response.status===429) {
        const retry=response.headers.get('Retry-After');
        const delay=Number(retry);
        error.retryAfter=Date.now()+(delay>0?delay*1000:60000);
      }
      throw error;
    }
    const data = await response.json();
    if (data.error) throw new Error('Sözlük geçici olarak yanıt vermiyor');
    return {cards:(data.query?.pages ?? []).map(page => fromPage(page,lang,'hard')).filter(Boolean),cursor:data.continue ?? null};
  }
  return {codes,buckets,key,fromPage,batch};
})();
if (typeof module !== 'undefined') module.exports = Lexicon;

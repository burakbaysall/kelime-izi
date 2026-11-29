const WordBranches = (() => {
  const dictionaryLanguages={tr:'Turkish',en:'English',la:'Latin'};
  const descendantLanguages=new Set(['tr','en','fr','de','es','it','pt','nl','ru','el','ar','fa','ja','sv','da','no','fi','pl','ro','az','uk','hi','id','cs','bg','sr','hr','eo']);
  const wordPattern=/^\p{L}[\p{L}\p{M} ’'\u2010-]{0,47}$/u;
  const blocked=/\b(?:offensive|vulgar|slur|uncertain|possibly|probably)\b/i;
  const normalize=term=>Lexicon.key(term).normalize('NFC');
  const lookupKey=(card)=>card.lang+':'+normalize(card.word);

  // Common examples with their own dictionary entries take priority on the result card.
  const examplesByWord={
    'tr:kitap':['kitapçı','kitaplık','kitapçık'],
    'tr:kahve':['kahveci','kahvecilik','kahvehane'],
    'tr:şemsiye':['şemsiyeci','şemsiyelik','şemsiyesiz'],
    'tr:pencere':['pencereli','penceresiz','pencerecik'],
    'tr:saat':['saatçi','saatçilik','saatlik'],
    'tr:şeker':['şekerci','şekerleme','şekerli'],
    'tr:zeytin':['zeytinlik','zeytinci','zeytinyağı'],
    'tr:kalem':['kalemlik','kalemdan'],
    'tr:limon':['limonlu','limonluk'],
    'tr:futbol':['futbolcu','futbolculuk'],
    'en:school':['schoolteacher','schoolhouse','schoolboy','schoolgirl'],
    'en:coffee':['coffeemaker','coffeehouse','coffeepot'],
    'en:window':['windowless','windowpane','windowsill'],
    'en:robot':['robotic','robotics','robotize'],
    'en:music':['musical','musician','musicology']
  };

  function examples(card) {
    return (examplesByWord[lookupKey(card)]??[]).map(word=>({
      word,lang:card.lang,url:(card.lang==='tr'?'https://sozluk.gov.tr/kelime/':
        'https://en.wiktionary.org/wiki/')+encodeURIComponent(word)
    }));
  }

  function splitFields(raw) {
    const parts=[];
    let start=0, depth=0;
    for(let index=0;index<raw.length;index++) {
      const pair=raw.slice(index,index+2);
      if (pair==='{{'||pair==='[[') {depth++;index++;}
      else if(pair==='}}'||pair===']]') {depth--;index++;}
      else if(raw[index]==='|'&&!depth) {parts.push(raw.slice(start,index).trim());start=index+1;}
    }
    parts.push(raw.slice(start).trim());
    return parts;
  }

  function templates(raw) {
    const values=[];
    let start=0, depth=0;
    for(let index=0;index<raw.length-1;index++) {
      const pair=raw.slice(index,index+2);
      if (pair==='{{') {
        if(depth===0) start=index+2;
        depth++;
        index++;
      } else if(pair==='}}'&&depth) {
        if(--depth===0) values.push(splitFields(raw.slice(start,index)));
        index++;
      }
    }
    return values;
  }

  function terms(fields) {
    return fields.filter(value=>value&&!/^[a-z\d_-]+=/.test(value));
  }

  function glossaryTerm(text) {
    const wikilink=/^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/.exec(text);
    const inline=templates(text).find(([name])=>/^(?:l|m)$/.test(name));
    return (wikilink?.[1]??inline?.[2]??text).split('<')[0].trim();
  }

  function extract(page,lang) {
    const revision=page.revisions?.[0];
    const raw=revision?.slots?.main?.content;
    if(!raw||!dictionaryLanguages[lang]) return null;
    const blocks=raw.split(/^==([^=\n]+)==[ \t]*\r?$/m);
    const index=blocks.indexOf(dictionaryLanguages[lang]);
    let languageBlock=index<1?'':blocks[index+1];
    if (!languageBlock) return null;
    const etymologies=languageBlock.split(/^={3,}\s*Etymology \d+\s*=+[ \t]*$/m);
    if (etymologies.length>2) {
      // A separate inflection entry can share a page with the actual word.
      const baseForms=etymologies.slice(1).filter(section=>!/^#\s*\{\{(?:inflection of|plural of|verb form of)\|/m.test(section));
      if(baseForms.length!==1) return null;
      [languageBlock]=baseForms;
    }
    const headings=languageBlock.split(/^={3,}\s*([^=\n]+)\s*={3,}[ \t]*\r?$/m);
    const groups={derived:[],descendants:[]};
    const seen=new Set([normalize(page.title)]);
    function add(code,value,group) {
      const word=glossaryTerm(value);
      const key=normalize(word);
      if(!descendantLanguages.has(code)||!wordPattern.test(word)||seen.has(key)) return;
      seen.add(key);
      groups[group].push([word,code]);
    }

    for(let index=1;index<headings.length;index+=2) {
      const title=headings[index].trim(), body=headings[index+1];
      if(title==='Derived terms') {
        for(const [name,...raw] of templates(body)) {
          if(blocked.test(raw.join(' '))) continue;
          const [code,...values]=terms(raw);
          if(code!==lang) continue;
          if(/^(?:col(?:[1-5])?|der[1-5])$/.test(name)) {
            for(const value of values) add(code,value,'derived');
          } else if(name==='l'&&values[0]) add(code,values[0],'derived');
        }
      }
      if(title==='Descendants') {
        for(const line of body.split('\n')) {
          // Indented descendants belong under the immediate descendant above them.
          if(!/^\*\s*\{\{/.test(line)||blocked.test(line)) continue;
          for(const [name,...raw] of templates(line)) {
            const [code,value]=terms(raw);
            if(/^(?:desc|descendant|desctree)$/.test(name)&&value) add(code,value,'descendants');
          }
        }
      }
    }
    const rank=([word])=>/[ -]/.test(word)?1:0;
    groups.derived.sort((left,right)=>rank(left)-rank(right));
    return groups.derived.length||groups.descendants.length ?
      {revision:revision.revid,derived:groups.derived.slice(0,5),descendants:groups.descendants.slice(0,5)} : null;
  }

  let entries={};
  let loading;
  let cooldown=0;
  const requests=new Map();

  function load() {
    loading??=fetch('./word-branches.json?v=10').then(response=>response.ok?response.json():{})
      .then(data=>{entries=data;}).catch(()=>{});
    return loading;
  }

  async function get(card,online) {
    await load();
    const key=lookupKey(card);
    if(Object.hasOwn(entries,key)) return entries[key];
    if(!online || Date.now()<cooldown || !dictionaryLanguages[card.lang]) return null;
    if(!requests.has(key)) {
      if(requests.size>=80) requests.delete(requests.keys().next().value);
      const params=new URLSearchParams({action:'query',titles:card.word,prop:'revisions',rvprop:'content|ids',
        rvslots:'main',format:'json',formatversion:'2',origin:'*'});
      requests.set(key,fetch('https://en.wiktionary.org/w/api.php?'+params,{
        signal:AbortSignal.timeout(4500),credentials:'omit',referrerPolicy:'no-referrer'
      }).then(async response=>{
        if(response.status===429) {
          const seconds=Number(response.headers.get('Retry-After'));
          cooldown=Date.now()+(seconds>0?seconds:60)*1000;
        }
        if(!response.ok) return null;
        const responseData=await response.json();
        const page=responseData.query?.pages?.[0];
        return page?extract(page,card.lang):null;
      }).catch(()=>null));
    }
    return requests.get(key);
  }

  return {extract,get,load,lookupKey,examples,dictionaryLanguages};
})();

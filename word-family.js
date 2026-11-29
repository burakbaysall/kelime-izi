const WordFamily = (() => {
  // Each entry groups attested words under a shared historical root.
  const curated = [
    ['Arapça','ktb', [['kitap','tr'],['kâtip','tr'],['mektup','tr'],['mektep','tr'],['kitabe','tr'],['kütüphane','tr']]],
    ['Arapça','slm', [['selam','tr'],['selamet','tr'],['teslim','tr']]],
    ['Arapça','ḥsb', [['muhasebe','tr'],['hesap','tr'],['mahsup','tr']]],
    ['Arapça','šams', [['şemsiye','tr'],['şems','tr'],['şemse','tr']]],
    ['Arapça','qahwa', [['kahve','tr'],['coffee','en'],['cafe','en']]],
    ['Arapça','ṣifr', [['zero','en'],['cipher','en'],['şifre','tr']]],
    ['Eski Yunanca','mousikḗ', [['müzik','tr'],['musiki','tr'],['müzisyen','tr'],['music','en'],['musical','en'],['musician','en']]],
    ['Eski Yunanca','ḗlektron', [['elektrik','tr'],['elektron','tr'],['elektronik','tr'],['electric','en'],['electron','en'],['electronic','en']]],
    ['Eski Yunanca','phōnḗ', [['telefon','tr'],['mikrofon','tr'],['telephone','en'],['microphone','en'],['phonetic','en'],['phonograph','en']]],
    ['Eski Yunanca','théatron', [['tiyatro','tr'],['teatral','tr'],['theater','en'],['theatrical','en']]],
    ['Latince','schola', [['school','en'],['scholar','en'],['scholastic','en']]],
    ['Latince','manus', [['manus','la'],['manual','en'],['manuscript','en'],['manufacture','en']]],
    ['Latince','aqua', [['aqua','la'],['aquarium','en'],['aquatic','en'],['aqueduct','en'],['akvaryum','tr']]],
    ['Latince','luna', [['luna','la'],['lunar','en'],['lunatic','en'],['lunation','en']]],
    ['Latince','vidēre', [['video','en'],['vision','en'],['visual','en']]],
    ['Latince','radius', [['radyo','tr'],['radyasyon','tr'],['radyatör','tr'],['radius','en'],['radio','en'],['radiation','en']]],
    ['Çekçe','robota', [['robot','en'],['robotic','en'],['robotics','en'],['robot','tr']]],
    ['Orta Latince','algebra', [['algebra','en'],['algebraic','en'],['algebraist','en']]],
    ['Arapça','ḳalam', [['kalem','tr'],['kalemdan','tr']]],
    ['Arapça','šʿr', [['şiir','tr'],['şair','tr'],['şuur','tr'],['şiar','tr']]],
    ['Farsça','bāzār', [['pazar','tr'],['bazaar','en'],['pazarlık','tr']]],
    ['Farsça','līmūn', [['limon','tr'],['limonata','tr'],['lemon','en'],['lemonade','en']]],
    ['Farsça','dīvār', [['duvar','tr'],['duvarcı','tr']]],
    ['Fransızca','garage', [['garaj','tr'],['garage','en']]],
    ['Fransızca','balcon', [['balkon','tr'],['balcony','en']]],
    ['Latince','docēre', [['doktor','tr'],['doktora','tr'],['doktrin','tr'],['doctor','en'],['doctorate','en'],['doctrine','en']]],
    ['Latince','familia', [['family','en'],['familiar','en'],['familiarity','en']]],
    ['Latince','statio', [['station','en'],['stationary','en'],['stationer','en']]],
    ['Latince','papyrus', [['paper','en'],['papyrus','en']]],
    ['Eski Yunanca','historía', [['history','en'],['historian','en'],['historic','en']]],
    ['Eski Yunanca','kínēma', [['sinema','tr'],['cinema','en'],['cinematic','en'],['cinematography','en']]]
  ];
  const wordKey=(lang,word)=>lang+':'+Lexicon.key(word);
  const handpicked=new Map();
  for (const [language,form,entries] of curated) {
    const words=entries.map(([word,lang])=>({
      word,lang,url:(lang==='tr'?'https://www.nisanyansozluk.com/kelime/':
        'https://www.etymonline.com/word/')+encodeURIComponent(word)
    })).filter(word=>word.lang!=='la');
    for(const [word,lang] of entries) handpicked.set(wordKey(lang,word),{language,form,words});
  }

  let byRoot=new Map();
  const canonicalLanguage=language=>language==='Rumca'?'Yunanca':language;
  function steps(card) {
    const pairs=card.chain ? card.chain.map(([code,form])=>[Lexicon.codes[code],form]) :
      (card.routes??[]).flatMap(route=>route.slice(0,-1));
    return pairs.flatMap(([language,form])=>{
      if (!language || !form || /[+/*]/.test(form) || /[+/]/.test(language)) return [];
      const [lemma]=form.split(' · ');
      return [{key:canonicalLanguage(language)+':'+Lexicon.key(lemma.trim()),language,form:lemma}];
    });
  }

  function index(deck) {
    byRoot=new Map();
    for (const card of deck) {
      const entry={word:card.word,lang:card.lang,url:card.sources?.[0]?.[1]};
      if (!entry.url) continue;
      for (const {key} of steps(card)) {
        if (!byRoot.has(key)) byRoot.set(key,new Map());
        byRoot.get(key).set(wordKey(entry.lang,entry.word),entry);
      }
    }
  }

  function related(card) {
    const otherWords=words=>[...new Map(words.filter(entry=>Lexicon.key(entry.word)!==Lexicon.key(card.word))
      .map(entry=>[wordKey(entry.lang,entry.word),entry])).values()].slice(0,5);
    const family=handpicked.get(wordKey(card.lang,card.word));
    if (family) return {...family,words:otherWords(family.words)};
    for (const root of steps(card).reverse()) {
      const words=otherWords([...(byRoot.get(root.key)?.values()??[])]);
      if (words.length) return {...root,words};
    }
    return null;
  }

  return {index,related};
})();

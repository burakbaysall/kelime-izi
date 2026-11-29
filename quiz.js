const Quiz = (() => {
  const languages = {tr:'Türkçe',en:'İngilizce'};
  const difficulties = {easy:'Easy',hard:'Hard'};
  const origins = Object.values(Lexicon.codes).filter(x=>x!=='Diller arası');
  const nearby = {
    'Latince':['Eski Fransızca','Orta Fransızca','Eski Yunanca','İtalyanca'],
    'Fransızca':['Eski Fransızca','İtalyanca','İspanyolca','Latince'],
    'Eski Fransızca':['Orta Fransızca','Anglo-Norman','Latince','Eski İngilizce'],
    'Eski İngilizce':['Orta İngilizce','Eski Norsça','Ön Cermence','Felemenkçe'],
    'Osmanlı Türkçesi':['Eski Anadolu Türkçesi','Eski Türkçe','Farsça','Arapça'],
    'Arapça':['Farsça','Osmanlı Türkçesi','Sanskritçe','Eski Yunanca'],
    'Farsça':['Arapça','Osmanlı Türkçesi','Sanskritçe','Eski Anadolu Türkçesi'],
    'Rumca':['Eski Yunanca','İtalyanca','Osmanlı Türkçesi','Farsça']
  };
  function t(lang,key,...args) {
    const value=UI[lang][key];
    return typeof value==='function' ? value(...args) : value;
  }

  function label(value,lang) {
    if (lang==='tr') return value;
    return value.split(' + ').map(part=>Object.hasOwn(EN_TERMS,part) ? EN_TERMS[part] : part).join(' + ');
  }

  function element(tag,text,className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function shuffled(values) {
    const list = [...values];
    for (let i=list.length-1;i>0;i--) {
      const j = Math.floor(Math.random()*(i+1));
      [list[i],list[j]] = [list[j],list[i]];
    }
    return list;
  }

  function originStep(card) {
    return card.difficulty==='hard' && card.chain.length>1 && card.chain[0][0]!==card.chain[1][0] ? 1 : 0;
  }

  function prepare(card,difficulty) {
    if (!card.chain) return {...card,difficulty};
    const [code] = card.chain[originStep({...card,difficulty})];
    return {...card,difficulty,answer:Lexicon.codes[code],
      routes:[[...card.chain].reverse().map(([language,word])=>[Lexicon.codes[language],word]).concat([[languages[card.lang],card.word]])]};
  }

  function question(card,lang) {
    if (card.form) return t(lang,'form',label(card.form.language,lang));
    if (card.chain) {
      const step=originStep(card);
      return step ? t(lang,'older',label(Lexicon.codes[card.chain[0][0]],lang)) : t(lang,'previous');
    }
    return QUESTION_TEXT[lang][card.id] ?? t(lang,'borrowed',card.lang);
  }

  function choicesFor(card,lang) {
    const supplied=card.options ?? [];
    const priority=card.difficulty==='hard' ? nearby[card.answer] ?? [] : [];
    const candidates=[...supplied,...priority,...shuffled(origins)];
    const renderOption=card.form ? value=>value : value=>label(value,lang);
    const displayed=new Set([renderOption(card.answer)]);
    const incorrect=[];
    for (const choice of candidates) {
      const title=renderOption(choice);
      if (displayed.has(title)) continue;
      displayed.add(title);
      incorrect.push(choice);
      if (incorrect.length===3) break;
    }
    return shuffled([card.answer,...incorrect]).map(value=>({value,title:renderOption(value)}));
  }

  function renderFamily(card,lang) {
    const section=element('div','','word-family');
    section.append(element('h3',t(lang,'family')));
    const family=WordFamily.related(card);
    if (!family) {
      section.append(element('p',t(lang,'familyEmpty'),'family-detail'));
      return section;
    }
    section.append(element('p',label(family.language,lang)+' · '+family.form,'family-detail'));
    const list=element('ul','','family-words');
    for (const {word,lang:wordLang,url} of family.words) {
      const item=element('li');
      const link=element('a',word);
      link.href=url;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.lang=wordLang;
      link.setAttribute('aria-label',word+' · '+label(languages[wordLang],lang));
      item.append(link,element('small',label(languages[wordLang],lang)));
      list.append(item);
    }
    section.append(list);
    return section;
  }

  function renderStory(card,target,lang) {
    const routes = element('div','','routes');
    card.routes.forEach((route,index)=>{
      routes.append(element('p',t(lang,index?'branch':'path'),'routes-label'));
      const steps=element('ol','','route');
      for (const [language,word] of route) {
        const item=element('li'), step=element('span','','step');
        step.append(element('small',label(language,lang)),element('strong',word));
        item.append(step);
        steps.append(item);
      }
      routes.append(steps);
    });
    const sources=element('div','','source');
    const links=card.chain ? [
      ...card.sources.map(([name,url])=>[name.replace(' · CC BY-SA 4.0',''),url]),
      ['CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/']
    ] : card.sources;
    for (const [name,url] of links) {
      const link=element('a',name);
      link.href=url;
      link.target='_blank';
      link.rel='noopener noreferrer';
      sources.append(link);
    }
    const description=card.chain ? (card.gloss ? t(lang,'gloss')+' · '+card.gloss : '') :
      (lang==='en' ? EN_STORIES[card.id] : card.story);
    target.replaceChildren(routes,...(description?[element('p',description)]:[]),renderFamily(card,lang),sources);
  }


  async function loadDeck() {
    const content=await fetch('./deck.json').then(response=>response.ok?response.json():[]).catch(()=>[]);
    const unique=new Map();
    for (const card of [...STARTER.map(card=>prepare(card,'easy')),...content]) {
      const key=card.lang+':'+Lexicon.key(card.word);
      if (!unique.has(key)) unique.set(key,card);
    }
    const deck=[...unique.values()];
    WordFamily.index(deck);
    return deck;
  }

  function bindSwipe(swipeCard,canAdvance,advance) {
    let swipeStart=null;
    swipeCard.addEventListener('pointerdown',event=>{
      if (event.pointerType!=='touch' || !event.isPrimary || !canAdvance() ||
        event.target.closest('a,button')) return;
      swipeStart={id:event.pointerId,x:event.clientX,y:event.clientY};
    });
    swipeCard.addEventListener('pointercancel',event=>{
      if (swipeStart?.id===event.pointerId) swipeStart=null;
    });
    swipeCard.addEventListener('pointerup',event=>{
      if (swipeStart?.id!==event.pointerId) return;
      const left=swipeStart.x-event.clientX;
      const vertical=Math.abs(swipeStart.y-event.clientY);
      swipeStart=null;
      if (left>=55 && left>vertical*1.5) advance();
    });
  }
  return {languages,difficulties,t,label,element,shuffled,prepare,question,choicesFor,renderStory,loadDeck,bindSwipe};
})();

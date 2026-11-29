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

  function addWords(parent,words,lang) {
    const list=element('ul','','family-words');
    const languageNames=new Intl.DisplayNames([lang],{type:'language'});
    for (const {word,lang:code,url} of words) {
      const item=element('li');
      const language=languages[code] ? label(languages[code],lang) : languageNames.of(code);
      const link=element('a',word);
      link.href=url;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.lang=code;
      item.append(link,element('small',language));
      list.append(item);
    }
    parent.append(list);
  }

  const entryKey=({word,lang})=>lang+':'+Lexicon.key(word);

  function collectWords(words) {
    const result=new Map();
    for (const entry of words) {
      const key=entryKey(entry);
      if(!result.has(key)) result.set(key,entry);
    }
    return [...result.values()].slice(0,8);
  }

  function addWordBranches(tree,card,lang,online) {
    const direct=element('div','','tree-branch direct-branch');
    const borrowed=element('div','','tree-branch');
    const related=element('div','','tree-branch');
    const references=element('div','','source');
    tree.append(direct,borrowed,related,references);
    const examples=WordBranches.examples(card);
    const family=WordFamily.related(card);
    const entries=words=>words.map(([word,code])=>({
      word,lang:code,url:'https://en.wiktionary.org/wiki/'+encodeURIComponent(word)
    }));

    function show(data) {
      const derivatives=collectWords([...examples,...entries(data?.derived??[])]);
      const descendants=entries(data?.descendants??[]);
      const included=new Set([...derivatives,...descendants].map(entryKey));
      const siblings=family?.words.filter(word=>!included.has(entryKey(word)))??[];
      direct.replaceChildren();
      borrowed.replaceChildren();
      related.replaceChildren();
      references.replaceChildren();
      direct.hidden=derivatives.length===0;
      borrowed.hidden=descendants.length===0;
      related.hidden=siblings.length===0;
      references.hidden=!data;

      if (derivatives.length) {
        direct.append(element('h4',t(lang,'derived',card.word)));
        addWords(direct,derivatives,lang);
      }
      if (descendants.length) {
        borrowed.append(element('h4',t(lang,'descendants')));
        addWords(borrowed,descendants,lang);
      }
      if (siblings.length) {
        related.append(element('h4',t(lang,'family')),
          element('p',label(family.language,lang)+' · '+family.form,'family-detail'));
        addWords(related,siblings,lang);
      }
      if (data) {
        const source=element('a','Wiktionary');
        source.href='https://en.wiktionary.org/w/index.php?title='+encodeURIComponent(card.word)+
          '&oldid='+data.revision+'#'+WordBranches.dictionaryLanguages[card.lang];
        source.target='_blank';
        source.rel='noopener noreferrer';
        const license=element('a','CC BY-SA 4.0');
        license.href='https://creativecommons.org/licenses/by-sa/4.0/';
        license.target='_blank';
        license.rel='noopener noreferrer';
        references.append(source,license);
      }
    }

    show(null);
    WordBranches.get(card,online).then(data=>{if(data) show(data);}).catch(()=>{});
  }

  function tellRoute(route,lang) {
    const forms=route.map(([language,word])=>label(language,lang)+' “'+word+'”');
    const source=forms[0], modern=forms.at(-1);
    if (forms.length===1) return t(lang,'journeySingle',modern);
    if (forms.length===2) return t(lang,'journeyStart',source,modern);
    const middle=forms.slice(1,-1);
    if (middle.length===1) return t(lang,'journeyOneStep',source,middle[0],modern);
    const steps=new Intl.ListFormat(lang,{style:'long',type:'conjunction'}).format(middle);
    return t(lang,'journeyVia',source,steps,modern);
  }

  function addMeaningCard(after,card,lang) {
    const section=element('section','','meaning-card');
    section.hidden=true;
    after.before(section);
    WordMeanings.get(card).then(record=>{
      const translations=element('dl','','definition-list');
      const citations=new Map();
      const original=card.routes[0]?.[0];
      const originalMeaning=(lang==='tr'?record.originTr:record.originEn) || record.originEn;
      const translatedContext=lang==='tr'?record.contextTr:record.contextEn;
      const english=record.en || card.gloss;
      for (const [field,value] of [['tr',record.tr],['en',english]]) {
        if (!value) continue;
        translations.append(element('dt',t(lang,field==='tr'?'turkishMeaning':'englishMeaning')));
        const definition=element('dd',value);
        definition.lang=field;
        translations.append(definition);
        if (record[field+'Ref']) citations.set(t(lang,field==='tr'?'turkishMeaning':'englishMeaning'),
          WordMeanings.reference(record[field+'Ref']));
      }
      if (original && originalMeaning) {
        translations.append(element('dt',t(lang,'originMeaning',label(original[0],lang),original[1])));
        const root=element('dd',originalMeaning);
        root.lang=lang==='tr' && record.originTr?'tr':'en';
        translations.append(root);
        if(record.originRef) citations.set(t(lang,'originSource'),WordMeanings.reference(record.originRef));
      }
      if (translatedContext) {
        translations.append(element('dt',t(lang,'transmission')),element('dd',translatedContext));
      }
      if (!translations.childElementCount) return;
      if (record.contextUrl) citations.set(t(lang,'etymologySource'),record.contextUrl);
      const links=element('div','','source');
      if(record.trRef || record.enRef || record.originRef) {
        citations.set('CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/');
      }
      for (const [name,url] of citations) {
        const link=element('a',name);
        link.href=url;
        link.rel='noopener noreferrer';
        link.target='_blank';
        links.append(link);
      }
      section.append(element('h3',t(lang,'meanings')),translations,links);
      section.hidden=false;
    }).catch(()=>{});
  }

  function renderJourney(card,lang) {
    const section=element('section','','word-journey');
    section.append(element('h3',t(lang,'journey')));
    for (const [index,route] of card.routes.entries()) {
      if (!route.length) continue;
      if (index) section.append(element('h4',t(lang,'journeyBranch')));
      section.append(element('p',tellRoute(route,lang)));
    }
    const explanation=card.chain?'':(lang==='en' ? EN_STORIES[card.id] : card.story);
    if (explanation) section.append(element('p',explanation,'journey-note'));
    return section;
  }

  function renderStory(card,target,lang,online=true) {
    const tree=element('section','','word-family');
    tree.append(element('h3',t(lang,'tree')));
    card.routes.forEach((route,index)=>{
      tree.append(element('p',t(lang,index?'branch':'path'),'routes-label'));
      const steps=element('ol','','tree-line');
      route.forEach(([language,word],position)=>{
        const item=element('li','','tree-node');
        const stage=position===route.length-1?'currentStage':position===0?'rootStage':'middleStage';
        const title=element('span','','tree-term');
        title.append(element('strong',word),element('small',label(language,lang)));
        item.append(element('span',t(lang,stage),'tree-stage'),title);
        steps.append(item);
      });
      tree.append(steps);
    });
    addWordBranches(tree,card,lang,online);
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
    const journey=renderJourney(card,lang);
    target.replaceChildren(journey,tree,sources);
    addMeaningCard(journey,card,lang);
  }


  function markOption(button,result,lang) {
    const previous=button.querySelector('.option-result');
    if (previous?.dataset.result===result) return;
    previous?.remove();
    button.classList.toggle('correct',result==='correct');
    button.classList.toggle('wrong',result==='wrong');
    if (!result) return;
    const icon=element('span',result==='correct'?'✓':'✕','option-result');
    icon.dataset.result=result;
    icon.setAttribute('role','img');
    icon.setAttribute('aria-label',t(lang,result==='correct'?'correctOption':'wrongOption'));
    button.append(icon);
  }

  function answerFeedback(target,correct,answer,lang) {
    const icon=element('span',correct?'✓':'✕','feedback-icon');
    icon.setAttribute('aria-hidden','true');
    const copy=element('span','','feedback-copy');
    copy.append(element('strong',t(lang,correct?'correct':'incorrect')));
    if (!correct) copy.append(element('span',t(lang,'correction',answer)));
    target.replaceChildren(icon,copy);
    target.classList.toggle('miss',!correct);
  }

  async function loadDeck() {
    WordMeanings.load();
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
  return {languages,difficulties,t,label,element,shuffled,prepare,question,choicesFor,renderStory,markOption,answerFeedback,loadDeck,bindSwipe};
})();

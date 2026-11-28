'use strict';

const byId = id => document.getElementById(id);
const languages = {tr:'Türkçe',en:'İngilizce'};
const difficulties = {easy:'Easy',hard:'Hard'};
const badges = [
  {name:'İlk İz',desc:'İlk kelimeyi doğru bil.',goal:1,metric:s=>s.correct},
  {name:'Seri Kaşif',desc:'Art arda 5 doğru cevap ver.',goal:5,metric:s=>s.best},
  {name:'Kök Dedektifi',desc:'Hard modunda 10 doğru cevap ver.',goal:10,metric:s=>s.hard},
  {name:'İki Dilli',desc:'Her dil modunda en az 5 doğru cevap ver.',goal:5,metric:s=>Math.min(s.tr,s.en)},
  {name:'İpucusuz Usta',desc:'İpucu açmadan art arda 8 doğru cevap ver.',goal:8,metric:s=>s.bestWithoutHint},
  {name:'Kelime Gezgini',desc:'25 benzersiz kelimeyi cevapla.',goal:25,metric:s=>s.unique},
  {name:'Arşivci',desc:'100 benzersiz kelimeyi cevapla.',goal:100,metric:s=>s.unique},
  {name:'Etimoloji Ustası',desc:'100 doğru cevap ver.',goal:100,metric:s=>s.correct}
];
const defaults = {total:0,correct:0,unique:0,tr:0,en:0,hard:0,streak:0,best:0,withoutHint:0,bestWithoutHint:0};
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
let db, stats, current;
const seen = new Set();
let catalog = [];
let mode = {lang:'tr',difficulty:'easy'};
let pending = false;
let usedHint = false;
let bookIndex = 0;
let batchState = {};
let remote = {tr:[],en:[]};
const bookPageSize = 20;
const searchAgain = {tr:0,en:0};
const searching = new Set();

function t(key,...args) {
  const value=UI[mode.lang][key];
  return typeof value==='function' ? value(...args) : value;
}

function label(value) {
  if (mode.lang==='tr') return value;
  return value.split(' + ').map(part=>Object.hasOwn(EN_TERMS,part) ? EN_TERMS[part] : part).join(' + ');
}

function localizeUi() {
  document.documentElement.lang=mode.lang;
  byId('sections').setAttribute('aria-label',t('sections'));
  const labels={
    'play-tab':'play','book-tab':'book','badges-tab':'badges','play-title':'heading',
    'book-title':'book','badges-title':'badges','filter-label':'language','difficulty-label':'difficulty',
    'hint-button':'hint','retry':'retry','next':'next','book-more':'more',
    'swipe-hint':'swipe'
  };
  for (const [id,key] of Object.entries(labels)) byId(id).textContent=t(key);
  for (const button of byId('filters').children) button.textContent=label(languages[button.dataset.value]);
}

function badgeText(badge) {
  return mode.lang==='en' ? EN_BADGES[badges.indexOf(badge)] : [badge.name,badge.desc];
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

function question(card) {
  if (card.form) return t('form',label(card.form.language));
  if (card.chain) {
    const step=originStep(card);
    return step ? t('older',label(Lexicon.codes[card.chain[0][0]])) : t('previous');
  }
  return QUESTION_TEXT[mode.lang][card.id] ?? t('borrowed',card.lang);
}

function hintFor(card) {
  if (card.form || card.difficulty==='hard') return '';
  return HINT_TEXT[mode.lang][card.id] ?? '';
}

function sourceForm(card) {
  if (card.chain) return [Lexicon.codes[card.chain[0][0]],card.chain[0][1]];
  return card.routes[0].at(-2);
}

function replayQuestion(card,lane,round) {
  if (round%2===0) return card;
  const [language,form]=sourceForm(card);
  const forms=shuffled(lane.filter(other=>other.word!==card.word).map(sourceForm));
  const options=[...new Set(forms.filter(([name])=>name===language).map(([,term])=>term)
    .concat(forms.map(([,term])=>term)))].filter(term=>Lexicon.key(term)!==Lexicon.key(form));
  if (options.length<3) return card;
  return {...card,form:{language},answer:form,options:options.slice(0,3)};
}

function storeRequest(request) {
  return new Promise((resolve,reject)=>{
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(request.error);
  });
}

function complete(transaction) {
  return new Promise((resolve,reject)=>{
    transaction.oncomplete = resolve;
    transaction.onabort = ()=>reject(transaction.error);
    transaction.onerror = ()=>reject(transaction.error);
  });
}

async function openHistory() {
  const request = indexedDB.open('kelime-izi-history',2);
  request.onupgradeneeded = event=>{
    const database=request.result;
    const tx=request.transaction;
    if (event.oldVersion===0) {
      database.createObjectStore('seen',{keyPath:'key'});
      database.createObjectStore('state');
      database.createObjectStore('book',{autoIncrement:true});
    }
    const answered=database.createObjectStore('answered');
    if (event.oldVersion===1) {
      const cursor=tx.objectStore('book').openCursor();
      cursor.onsuccess=()=>{
        if (!cursor.result) return;
        answered.put(true,Lexicon.key(cursor.result.value.word));
        cursor.result.continue();
      };
    }
  };
  const opening=storeRequest(request);
  return new Promise((resolve,reject)=>{
    let blocked=false;
    request.onblocked=()=>{
      blocked=true;
      reject(new Error('Game history is open in another tab'));
    };
    opening.then(database=>{
      if (blocked) database.close();
      else {
        database.onversionchange=()=>database.close();
        resolve(database);
      }
    },reject);
  });
}

async function initializeHistory() {
  db = await openHistory();
  const tx = db.transaction(['seen','state','book','answered'],'readwrite');
  const done = complete(tx);
  const state = tx.objectStore('state');
  const progress = await storeRequest(state.get('progress'));
  if (!progress) {
    let legacy;
    try {legacy=JSON.parse(localStorage.getItem('kelime-izi.v1'));} catch {}
    const total = Number.isSafeInteger(legacy?.total) && legacy.total >= 0 ? legacy.total : 0;
    const correct = Number.isSafeInteger(legacy?.correct) && legacy.correct >= 0 ? Math.min(total,legacy.correct) : 0;
    let unique = 0;
    for (const card of LEGACY_CARDS) {
      if (!Array.isArray(legacy?.book) || !legacy.book.includes(card.id)) continue;
      tx.objectStore('seen').put({key:Lexicon.key(card.word)});
      tx.objectStore('book').add(card);
      tx.objectStore('answered').put(true,Lexicon.key(card.word));
      unique++;
    }
    state.put({...defaults,total,correct,unique},'progress');
  }
  await done;
  const read = db.transaction(['seen','state'],'readonly');
  const [keys,storedStats,selection,storedWiki] = await Promise.all([
    storeRequest(read.objectStore('seen').getAllKeys()),
    storeRequest(read.objectStore('state').get('progress')),
    storeRequest(read.objectStore('state').get('mode')),
    storeRequest(read.objectStore('state').get('wiki'))
  ]);
  for (const key of keys) seen.add(key);
  stats = {...defaults,...storedStats};
  if (storedWiki) ({batchState,remote}=storedWiki);
  if (selection && languages[selection.lang] && difficulties[selection.difficulty]) mode=selection;
}

async function reserve(card) {
  const key=Lexicon.key(card.word);
  const tx=db.transaction(['seen','state'],'readwrite');
  const done=complete(tx);
  const store=tx.objectStore('seen');
  const exists=await storeRequest(store.getKey(key));
  if (!exists) {
    store.add({key});
    tx.objectStore('state').put(key,'lastWord');
  }
  await done;
  seen.add(key);
  return !exists;
}

async function replay(lane) {
  const tx=db.transaction('state','readwrite');
  const done=complete(tx);
  const state=tx.objectStore('state');
  const scope='replay:'+mode.lang+':'+mode.difficulty;
  const [stored,last]=await Promise.all([storeRequest(state.get(scope)),storeRequest(state.get('lastWord'))]);
  const session=stored ?? {remaining:[],round:0};
  const byWord=new Map(lane.map(card=>[Lexicon.key(card.word),card]));
  session.remaining=session.remaining.filter(key=>byWord.has(key));
  const singleRepeat=session.remaining.length===1 && session.remaining[0]===last && byWord.size>1;
  if (!session.remaining.length || singleRepeat) {
    session.remaining=shuffled(byWord.keys());
    session.round++;
  }
  const index=session.remaining.findIndex(key=>key!==last);
  const [key]=session.remaining.splice(Math.max(0,index),1);
  state.put(session,scope);
  state.put(key,'lastWord');
  await done;
  return replayQuestion(prepare(byWord.get(key),mode.difficulty),lane,session.round);
}

function updateHeader() {
  byId('score').textContent=t('score',stats.correct,stats.total);
  for (const [id,active] of [['filters',mode.lang],['difficulties',mode.difficulty]]) {
    for (const button of byId(id).children) button.setAttribute('aria-pressed',button.dataset.value===active);
  }
}

function status(text,retry=false) {
  byId('status').textContent=text;
  byId('status').hidden=!text;
  byId('retry').hidden=!retry;
}

function renderStory(card,target) {
  const routes = element('div','','routes');
  card.routes.forEach((route,index)=>{
    routes.append(element('p',t(index?'branch':'path'),'routes-label'));
    const steps=element('ol','','route');
    for (const [language,word] of route) {
      const item=element('li'), step=element('span','','step');
      step.append(element('small',label(language)),element('strong',word));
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
  const description=card.chain ? (card.gloss ? t('gloss')+' · '+card.gloss : '') :
    (mode.lang==='en' ? EN_STORIES[card.id] : card.story);
  target.replaceChildren(routes,...(description?[element('p',description)]:[]),sources);
}

function renderCard(card,focus) {
  const head=byId('card-head');
  head.dataset.lang=card.lang;
  head.dataset.initial=[...card.word][0];
  byId('language').textContent=label(languages[card.lang])+' · '+difficulties[card.difficulty];
  const word=byId('word');
  word.lang=card.lang;
  word.textContent=card.word;
  const hint=hintFor(card);
  byId('prompt').textContent=question(card);
  const supplied=card.options ?? [];
  const priority=card.difficulty==='hard' ? nearby[card.answer] ?? [] : [];
  const candidates=[...supplied,...priority,...shuffled(origins)];
  const renderOption=card.form ? value=>value : label;
  const displayed=new Set([renderOption(card.answer)]);
  const incorrect=[];
  for (const choice of candidates) {
    const title=renderOption(choice);
    if (displayed.has(title)) continue;
    displayed.add(title);
    incorrect.push(choice);
    if (incorrect.length===3) break;
  }
  const choices=shuffled([card.answer,...incorrect]);
  byId('options').replaceChildren(...choices.map((choice,index)=>{
    const button=element('button','','option');
    button.dataset.option=choice;
    button.append(element('span','ABCD'[index],'letter'),element('span',renderOption(choice)));
    button.addEventListener('click',()=>answer(choice));
    return button;
  }));
  usedHint=false;
  byId('pre-answer').hidden=!hint;
  byId('hint-button').setAttribute('aria-expanded','false');
  byId('hint').textContent=hint;
  byId('hint').hidden=true;
  byId('reveal').hidden=true;
  byId('card').hidden=false;
  if(focus) word.focus({preventScroll:true});
}

async function answer(choice) {
  if (pending || !current || !byId('reveal').hidden) return;
  pending=true;
  status('');
  const correct=choice===current.answer;
  try {
    const tx=db.transaction(['state','book','answered'],'readwrite');
    const done=complete(tx);
    const state=tx.objectStore('state');
    const answered=tx.objectStore('answered');
    const key=Lexicon.key(current.word);
    const [previous,alreadyAnswered]=await Promise.all([storeRequest(state.get('progress')),storeRequest(answered.getKey(key))]);
    const before={...defaults,...previous};
    const after={...before,total:before.total+1,unique:before.unique+Number(!alreadyAnswered),correct:before.correct+Number(correct)};
    after[current.lang]+=Number(correct);
    after.hard+=Number(correct && current.difficulty==='hard');
    after.streak=correct ? before.streak+1 : 0;
    after.best=Math.max(before.best,after.streak);
    after.withoutHint=correct && !usedHint ? before.withoutHint+1 : 0;
    after.bestWithoutHint=Math.max(before.bestWithoutHint,after.withoutHint);
    state.put(after,'progress');
    if (!alreadyAnswered) {
      answered.add(true,key);
      tx.objectStore('book').add(current);
    }
    await done;
    stats=after;
    updateHeader();
    const earned=badges.filter(b=>b.metric(before)<b.goal && b.metric(after)>=b.goal);
    byId('unlocked').textContent=earned.length?t('unlock',earned.map(b=>badgeText(b)[0])):'';
    byId('unlocked').hidden=!earned.length;
    for (const button of byId('options').children) {
      button.disabled=true;
      if (button.dataset.option===current.answer) button.classList.add('correct');
      else if (button.dataset.option===choice) button.classList.add('wrong');
    }
    byId('pre-answer').hidden=true;
    byId('hint').hidden=true;
    const feedback=byId('feedback');
    feedback.textContent=correct?t('correct'):t('correction',current.form?current.answer:label(current.answer));
    feedback.classList.toggle('miss',!correct);
    renderStory(current,byId('story'));
    byId('reveal').hidden=false;
    feedback.focus({preventScroll:true});
  } catch {
    status(t('saveError'));
  } finally {
    pending=false;
  }
}

function saveDiscovery() {
  const tx=db.transaction('state','readwrite');
  tx.objectStore('state').put({batchState,remote},'wiki');
  return complete(tx);
}

async function discover(lang) {
  if (searching.has(lang) || searchAgain[lang]>Date.now()) return;
  const sources=Lexicon.buckets[lang];
  const states=batchState[lang] ??= Object.fromEntries(sources.map(name=>[name,{cursor:{},finished:false}]));
  for (const name of sources) states[name] ??= {cursor:{},finished:false};
  const cooldown=Math.max(...sources.map(name=>states[name].retryAfter??0));
  if (cooldown>Date.now()) return;
  const available=shuffled(sources.filter(name=>!states[name].finished)).slice(0,2);
  if (!available.length) return;
  searching.add(lang);
  searchAgain[lang]=Date.now()+20000;
  try {
    const results=await Promise.allSettled(available.map(async name=>{
      try {
        const result=await Lexicon.batch(lang,name,states[name].cursor,AbortSignal.timeout(6500));
        states[name]={cursor:result.cursor,finished:!result.cursor};
        return result.cards;
      } catch (error) {
        if (error.retryAfter) states[name].retryAfter=error.retryAfter;
        throw error;
      }
    }));
    const known=new Set(remote[lang].map(card=>Lexicon.key(card.word)));
    for (const result of results) {
      if (result.status!=='fulfilled') continue;
      for (const card of result.value) {
        const key=Lexicon.key(card.word);
        if (seen.has(key) || known.has(key)) continue;
        known.add(key);
        remote[lang].push(card);
      }
    }
    await saveDiscovery();
  } finally {
    searching.delete(lang);
  }
}

async function next(focus=true) {
  if (pending || !db) return;
  pending=true;
  for (const button of document.querySelectorAll('.preferences button')) button.disabled=true;
  current=null;
  byId('card').hidden=true;
  status('');
  try {
    const {lang,difficulty}=mode;
    const languageDeck=catalog.filter(card=>card.lang===lang);
    const selectedDeck=languageDeck.filter(card=>card.difficulty===difficulty);
    const lane=selectedDeck.length ? selectedDeck : languageDeck;
    const local=shuffled(lane.filter(card=>!seen.has(Lexicon.key(card.word))));
    for (const card of local) {
      if (!await reserve(card)) continue;
      current=prepare(card,difficulty);
      break;
    }
    if (!current) {
      const online=remote[lang];
      while (online.length && !current) {
        const card=online.pop();
        if (seen.has(Lexicon.key(card.word)) || !await reserve(card)) continue;
        current=prepare(card,difficulty);
      }
      if (current) await saveDiscovery();
      if (!online.length) discover(lang).catch(()=>{});
      if (!current) current=await replay(lane);
    }
    renderCard(current,focus);
  } catch {
    status(t('cardError'),true);
  } finally {
    for (const button of document.querySelectorAll('.preferences button')) button.disabled=false;
    pending=false;
  }
}

async function loadBook() {
  const list=byId('entries');
  const more=byId('book-more');
  more.disabled=true;
  try {
    const index=bookIndex;
    const request=db.transaction('book','readonly').objectStore('book')
      .openCursor(index ? IDBKeyRange.upperBound(index,true) : null,'prev');
    const {items,cursor}=await new Promise((resolve,reject)=>{
      const items=[];
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const cursor=request.result;
        if (!cursor || items.length===bookPageSize) return resolve({items,cursor:Boolean(cursor)});
        items.push([cursor.key,cursor.value]);
        cursor.continue();
      };
    });
    if (!index) list.replaceChildren();
    for (const [key,card] of items) {
      const entry=element('details');
      const summary=element('summary',card.word);
      summary.lang=card.lang;
      const language=element('small',label(languages[card.lang] ?? 'Latince'));
      language.lang=mode.lang;
      summary.append(language);
      const detail=element('div','','book-detail');
      renderStory(card,detail);
      entry.append(summary,detail);
      list.append(entry);
      bookIndex=key;
    }
    if (!list.children.length) list.append(element('p',t('emptyBook'),'empty'));
    more.hidden=!cursor;
  } catch {
    list.replaceChildren(element('p',t('bookError'),'empty'));
  } finally {
    more.disabled=false;
  }
}

function renderBadges() {
  const items=badges.map(badge=>{
    const value=Math.min(badge.goal,badge.metric(stats));
    const earned=value>=badge.goal;
    const item=element('li');
    item.dataset.earned=String(earned);
    const [name,description]=badgeText(badge);
    item.append(element('small',earned?t('earned'):value+' / '+badge.goal),element('h2',name),element('p',description));
    return item;
  });
  byId('badge-list').replaceChildren(...items);
  byId('badge-count').textContent=t('earnedCount',items.filter(item=>item.dataset.earned==='true').length,badges.length);
}

function show(section) {
  for (const id of ['play','book','badges']) {
    byId(id).hidden=id!==section;
    byId(id+'-tab').setAttribute('aria-pressed',id===section);
  }
  if (section==='book' && db) {
    bookIndex=0;
    loadBook();
  }
  if (section==='badges' && stats) renderBadges();
  if (section!=='play') byId(section+'-title').focus();
}

for (const [id,key] of [['filters','lang'],['difficulties','difficulty']]) {
  for (const button of byId(id).children) {
    button.addEventListener('click',()=>{
      if (pending || !db || mode[key]===button.dataset.value) return;
      mode={...mode,[key]:button.dataset.value};
      db.transaction('state','readwrite').objectStore('state').put(mode,'mode');
      localizeUi();
      updateHeader();
      next();
    });
  }
}
for (const id of ['play','book','badges']) byId(id+'-tab').addEventListener('click',()=>show(id));
byId('book-more').addEventListener('click',loadBook);
byId('retry').addEventListener('click',()=>db&&stats?next():start());
function advance() {
  if (pending || byId('reveal').hidden) return;
  next();
  byId('play-title').scrollIntoView({block:'nearest'});
}

const swipeCard=byId('card');
let swipeStart=null;
swipeCard.addEventListener('pointerdown',event=>{
  if (event.pointerType!=='touch' || !event.isPrimary || byId('reveal').hidden ||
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
byId('next').addEventListener('click',advance);
byId('hint-button').addEventListener('click',()=>{
  usedHint=true;
  const hint=byId('hint');
  hint.hidden=!hint.hidden;
  byId('hint-button').setAttribute('aria-expanded',!hint.hidden);
});

async function start() {
  status(t('loading'));
  try {
    const history=initializeHistory();
    const deck=fetch('./deck.json').then(response=>response.ok?response.json():[]).catch(()=>[]);
    const [,content]=await Promise.all([history,deck]);
    const unique=new Map();
    for (const card of [...STARTER.map(card=>prepare(card,'easy')),...content]) {
      const key=card.lang+':'+Lexicon.key(card.word);
      if (!unique.has(key)) unique.set(key,card);
    }
    catalog=[...unique.values()];
    localizeUi();
    updateHeader();
    await next(false);
  } catch {
    status(t('historyError'),true);
  }
}
start();

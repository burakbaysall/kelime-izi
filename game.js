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

function prepare(card,difficulty) {
  if (!card.chain) return {...card,difficulty};
  const step=difficulty==='hard' && card.chain.length>1 && card.chain[0][0]!==card.chain[1][0] ? 1 : 0;
  const [code,term] = card.chain[step];
  const firstLanguage=Lexicon.codes[card.chain[0][0]];
  return {...card,difficulty,answer:Lexicon.codes[code],
    hint:'Kaynak biçim: '+term,
    prompt:step ? firstLanguage+' biçiminin dayandığı daha eski “'+term+'” hangi dildeydi?' :
      'Bu sözcüğün bir önceki biçimi hangi dildeydi?',
    routes:[[...card.chain].reverse().map(([language,word])=>[Lexicon.codes[language],word]).concat([[languages[card.lang],card.word]])],
    story:card.gloss ? 'Sözlükteki İngilizce anlamı: '+card.gloss : ''};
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
  const request = indexedDB.open('kelime-izi-history',1);
  request.onupgradeneeded = ()=>{
    const database = request.result;
    database.createObjectStore('seen',{keyPath:'key'});
    database.createObjectStore('state');
    database.createObjectStore('book',{autoIncrement:true});
  };
  return storeRequest(request);
}

async function initializeHistory() {
  db = await openHistory();
  const tx = db.transaction(['seen','state','book'],'readwrite');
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
  const key = Lexicon.key(card.word);
  const tx = db.transaction('seen','readwrite');
  const done = complete(tx);
  const store = tx.objectStore('seen');
  const exists = await storeRequest(store.getKey(key));
  if (!exists) store.add({key});
  await done;
  seen.add(key);
  return !exists;
}

function updateHeader() {
  byId('score').textContent = stats.correct+' / '+stats.total+' doğru';
  byId('pool').textContent = new Intl.NumberFormat('tr-TR').format(catalog.length)+' hazır kart';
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
    routes.append(element('p',index?'Başka bir kol':'Kelimenin yolu','routes-label'));
    const steps=element('ol','','route');
    for (const [language,word] of route) {
      const item=element('li'), step=element('span','','step');
      step.append(element('small',language),element('strong',word));
      item.append(step);
      steps.append(item);
    }
    routes.append(steps);
  });
  const sources=element('div','','source');
  for (const [name,url] of card.sources) {
    const link=element('a',name);
    link.href=url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    sources.append(link);
  }
  target.replaceChildren(routes,...(card.story?[element('p',card.story)]:[]),sources);
}

function renderCard(card,focus) {
  const head=byId('card-head');
  head.dataset.lang=card.lang;
  head.dataset.initial=[...card.word][0];
  byId('language').textContent=languages[card.lang]+' · '+difficulties[card.difficulty];
  const word=byId('word');
  word.lang=card.lang;
  word.textContent=card.word;
  byId('prompt').textContent=card.prompt ?? (card.lang==='tr'
    ? 'Bu kelime Türkçeye hangi dilden geçti?'
    : 'Bu kelime İngilizceye hangi dilden geçti?');
  const incorrect=card.options && !origins.includes(card.answer) && !nearby[card.answer] ? card.options :
    [...new Set([...(card.difficulty==='hard' ? nearby[card.answer] ?? [] : []),...(card.options ?? []),...shuffled(origins)])];
  const choices=shuffled([card.answer,...incorrect.filter(value=>value!==card.answer).slice(0,card.difficulty==='easy'?2:4)]);
  byId('options').replaceChildren(...choices.map((choice,index)=>{
    const button=element('button','','option');
    button.dataset.option=choice;
    button.append(element('span','ABCDE'[index],'letter'),element('span',choice));
    button.addEventListener('click',()=>answer(choice));
    return button;
  }));
  usedHint=false;
  byId('pre-answer').hidden=card.difficulty==='hard';
  byId('hint-button').setAttribute('aria-expanded','false');
  byId('hint').textContent=card.hint;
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
    const tx=db.transaction(['state','book'],'readwrite');
    const done=complete(tx);
    const state=tx.objectStore('state');
    const before={...defaults,...await storeRequest(state.get('progress'))};
    const after={...before,total:before.total+1,unique:before.unique+1,correct:before.correct+Number(correct)};
    after[current.lang]+=Number(correct);
    after.hard+=Number(correct && current.difficulty==='hard');
    after.streak=correct ? before.streak+1 : 0;
    after.best=Math.max(before.best,after.streak);
    after.withoutHint=correct && !usedHint ? before.withoutHint+1 : 0;
    after.bestWithoutHint=Math.max(before.bestWithoutHint,after.withoutHint);
    state.put(after,'progress');
    tx.objectStore('book').add(current);
    await done;
    stats=after;
    updateHeader();
    const earned=badges.filter(b=>b.metric(before)<b.goal && b.metric(after)>=b.goal);
    byId('unlocked').textContent=earned.length?'Rozet kazandın · '+earned.map(b=>b.name).join(', '):'';
    byId('unlocked').hidden=!earned.length;
    for (const button of byId('options').children) {
      button.disabled=true;
      if (button.dataset.option===current.answer) button.classList.add('correct');
      else if (button.dataset.option===choice) button.classList.add('wrong');
    }
    byId('pre-answer').hidden=true;
    byId('hint').hidden=true;
    const feedback=byId('feedback');
    feedback.textContent=correct?'Doğru bildin.':'Doğru cevap · '+current.answer;
    feedback.classList.toggle('miss',!correct);
    renderStory(current,byId('story'));
    byId('reveal').hidden=false;
    feedback.focus({preventScroll:true});
  } catch {
    status('Cevap kaydedilemedi. Tekrar bir şık seç.');
  } finally {
    pending=false;
  }
}

async function discover(lang) {
  const sources=Lexicon.buckets[lang];
  const states=batchState[lang] ??= Object.fromEntries(sources.map(name=>[name,{cursor:{},finished:false}]));
  if (remote[lang].some(card=>!seen.has(Lexicon.key(card.word)))) return;
  const cooldown=sources.map(name=>states[name].retryAfter??0).reduce((latest,value)=>Math.max(latest,value),0);
  if (cooldown>Date.now()) return 'Wiktionary istekleri geçici olarak sınırlıyor. Daha sonra tekrar dene.';
  const available=shuffled(sources.filter(name=>!states[name].finished)).slice(0,2);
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
  remote[lang].push(...results.flatMap(result=>result.status==='fulfilled'?result.value:[]));
  if (results.length && results.every(result=>result.status==='rejected')) {
    return results.some(result=>result.reason?.retryAfter)
      ? 'Wiktionary istekleri geçici olarak sınırlıyor. Daha sonra tekrar dene.'
      : 'Wiktionary’ye ulaşılamadı. Bağlantını kontrol edip tekrar dene.';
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
    const lane=catalog.filter(card=>card.lang===mode.lang && card.difficulty===mode.difficulty);
    const candidates=shuffled(lane.filter(card=>!seen.has(Lexicon.key(card.word))));
    let discoveryMessage;
    if (!candidates.length && mode.difficulty==='hard') {
      status('Wiktionary’de yeni kartlar aranıyor…');
      discoveryMessage=await discover(mode.lang);
      candidates.push(...shuffled(remote[mode.lang].splice(0)).filter(card=>!seen.has(Lexicon.key(card.word))));
    }
    for (const card of candidates) {
      if (!await reserve(card)) continue;
      current=prepare(card,mode.difficulty);
      if (!catalog.includes(card)) remote[mode.lang].push(...candidates.filter(other=>other!==card && !seen.has(Lexicon.key(other.word))));
      break;
    }
    if (!candidates.some(card=>catalog.includes(card)) && mode.difficulty==='hard') {
      db.transaction('state','readwrite').objectStore('state').put({batchState,remote},'wiki');
    }
    if (current) {
      status('');
      renderCard(current,focus);
    } else if (mode.difficulty==='easy') {
      status('Bu dildeki Easy kartlarını tamamladın. Yeni kelimeler için Hard moduna geç.');
    } else {
      const exhausted=Object.values(batchState[mode.lang]??{}).every(source=>source.finished);
      status(discoveryMessage ?? (exhausted?'Bu sözlük kaynaklarında yeni kart kalmadı.':'Bu aramada yeni kart bulunamadı. Bir sonraki grubu ara.'),!exhausted);
    }
  } catch {
    status('Yeni kart yüklenemedi. Bağlantını ve tarayıcı depolama izinlerini kontrol edip tekrar dene.',true);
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
      summary.append(element('small',languages[card.lang] ?? 'Latince'));
      const detail=element('div','','book-detail');
      renderStory(card,detail);
      entry.append(summary,detail);
      list.append(entry);
      bookIndex=key;
    }
    if (!list.children.length) list.append(element('p','Cevapladığın kelimeler burada birikecek.','empty'));
    more.hidden=!cursor;
  } catch {
    list.replaceChildren(element('p','Defter geçici olarak açılamadı.','empty'));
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
    item.append(element('small',earned?'✓ Kazanıldı':value+' / '+badge.goal),element('h2',badge.name),element('p',badge.desc));
    return item;
  });
  byId('badge-list').replaceChildren(...items);
  byId('badge-count').textContent=items.filter(item=>item.dataset.earned==='true').length+' / '+badges.length+' kazanıldı';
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
      updateHeader();
      next();
    });
  }
}
for (const id of ['play','book','badges']) byId(id+'-tab').addEventListener('click',()=>show(id));
byId('book-more').addEventListener('click',loadBook);
byId('retry').addEventListener('click',()=>db&&stats?next():start());
byId('next').addEventListener('click',()=>{
  next();
  byId('play-title').scrollIntoView({block:'nearest'});
});
byId('hint-button').addEventListener('click',()=>{
  usedHint=true;
  const hint=byId('hint');
  hint.hidden=!hint.hidden;
  byId('hint-button').setAttribute('aria-expanded',!hint.hidden);
});

async function start() {
  status('Kelime kartları yükleniyor…');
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
    updateHeader();
    await next(false);
  } catch {
    status('Kelime geçmişi açılamadı. Tekrarı önlemek için tarayıcının site verilerine izin vermesi gerekiyor.',true);
  }
}
start();

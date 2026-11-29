'use strict';

const MESSAGES = {
  tr:{
    title:'2 kişilik oyun', home:'Ana ekran', choose:'Karakterini seç', create:'Oda kur', join:'Odaya katıl',
    invitation:'Oyun daveti', joinDirect:'Katıl', language:'Oyun dili', difficulty:'Zorluk', turkish:'Türkçe', english:'İngilizce', roomCode:'Oda kodu',
    copy:'Davet bağlantısını kopyala', start:'Oyunu başlat', leave:'Odadan ayrıl', rejoin:'Yeniden bağlan',
    restart:'Yeniden başlat', next:'Sonraki kart', swipe:'Sonraki kart için sola kaydır', chooseFirst:'Önce İrem veya Burak’ı seç.',
    badCode:'Oda kodunu kontrol et.', connecting:'Odaya bağlanılıyor…',
    hostWaiting:'Davet bağlantısını gönder. İkinci oyuncu bekleniyor.',
    ready:'İki oyuncu hazır.', guestWaiting:'Oda sahibinin oyunu başlatması bekleniyor.',
    answered:'Cevapladı', thinking:'Düşünüyor', disconnected:'Bağlantı kesildi. Aynı odaya yeniden bağlanabilirsin.',
    hostDisconnected:'Diğer oyuncunun yeniden bağlanması bekleniyor.',
    unavailable:'Odaya bağlanılamadı. Oda kodunu ve internet bağlantını kontrol et.',
    noNetwork:'Çok oyunculu bağlantı açılamadı. Bağlantını kontrol edip tekrar dene.',
    roomClosed:'Oda kapatıldı.', characterTaken:'Bu karakter seçilmiş. Diğer karakteri seç.',
    roomFull:'Bu odada iki oyuncu var.', version:'Oyun sürümleri farklı. İkiniz de bağlantıyı yeniden açın.',
    copied:'Davet bağlantısı kopyalandı.', copyFailed:'Bağlantıyı kopyalayamadım. Oda kodunu paylaşabilirsin.',
    waitAnswer:'Diğer oyuncunun cevabı bekleniyor.',
    score:n=>n+' puan', round:n=>'Tur '+n, me:name=>name+' · Sen',
    correct:'Doğru bildin.', incorrect:title=>'Doğru cevap · '+title, emptyDeck:'Bu odada soru yüklenemedi. Sayfayı yenileyip tekrar dene.'
  },
  en:{
    title:'Two-player game', home:'Home', choose:'Choose your character', create:'Create room', join:'Join room',
    invitation:'Game invitation', joinDirect:'Join', language:'Game language', difficulty:'Difficulty', turkish:'Turkish', english:'English', roomCode:'Room code',
    copy:'Copy invite link', start:'Start game', leave:'Leave room', rejoin:'Reconnect',
    restart:'Restart', next:'Next card', swipe:'Swipe left for the next card', chooseFirst:'Choose İrem or Burak first.',
    badCode:'Check the room code.', connecting:'Connecting to room…',
    hostWaiting:'Send the invite link. Waiting for a second player.',
    ready:'Both players are ready.', guestWaiting:'Waiting for the host to start the game.',
    answered:'Answered', thinking:'Thinking', disconnected:'Connection lost. You can reconnect to this room.',
    hostDisconnected:'Waiting for the other player to reconnect.',
    unavailable:'Could not join the room. Check the room code and your connection.',
    noNetwork:'Could not connect multiplayer. Check your internet connection and try again.',
    roomClosed:'The room has been closed.', characterTaken:'This character is taken. Choose the other character.',
    roomFull:'This room already has two players.', version:'Game versions differ. Both players should reopen the link.',
    copied:'Invite link copied.', copyFailed:'Could not copy the link. You can share the room code.',
    waitAnswer:'Waiting for the other player to answer.',
    score:n=>n+(n===1?' point':' points'), round:n=>'Round '+n, me:name=>name+' · You',
    correct:'Correct!', incorrect:title=>'Correct answer · '+title, emptyDeck:'Could not load questions for this room. Reload and try again.'
  }
};

const protocol='kelime-izi-duel-1';
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const names={irem:'İrem',burak:'Burak'};
const $=id=>document.getElementById(id);
const selected=()=>document.querySelector('input[name=character]:checked')?.value;
const normalizeCode=code=>code.toUpperCase().replace(/[\s-]/g,'');
const validCode=code=>code.length===10 && [...code].every(character=>alphabet.includes(character));
const displayCode=code=>code.slice(0,5)+'-'+code.slice(5);
const uniqueCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(10)),value=>alphabet[value%alphabet.length]).join('');
const newToken=()=>crypto.randomUUID();
const deckPromise=Quiz.loadDeck();

const params=new URLSearchParams(location.search);
let lang=params.get('lang')==='en'?'en':'tr';
let session=null, peer=null, conn=null, duel=null, snapshot=null;
let accepted=false, busy=false, timer=null, selection=null, noticeKey=null;
let lastRound=null, paintedStory=null;

function text(key,...args) {
  const value=MESSAGES[lang][key];
  return typeof value==='function'?value(...args):value;
}

function localize() {
  document.documentElement.lang=lang;
  document.title='Kelime İzi · '+text('title');
  $('home-link').href='./index.html?lang='+lang;
  for (const node of document.querySelectorAll('[data-text]')) {
    node.textContent=text(node.dataset.text);
  }
  if (noticeKey) $('notice').textContent=text(noticeKey);
}

function notice(key) {
  noticeKey=key;
  $('notice').textContent=key?text(key):'';
  $('notice').hidden=!key;
}

function setBusy(value) {
  busy=value;
  for (const button of $('setup').querySelectorAll('button')) button.disabled=value;
  $('rejoin').disabled=value;
}

function clearConnection() {
  clearTimeout(timer);
  timer=null;
  const oldPeer=peer, oldConn=conn;
  peer=null;
  conn=null;
  accepted=false;
  if (oldConn) oldConn.close();
  if (oldPeer) oldPeer.destroy();
}

function returnToSetup(message) {
  clearConnection();
  session=null;
  duel=null;
  snapshot=null;
  selection=null;
  lastRound=null;
  paintedStory=null;
  $('setup').hidden=false;
  $('room').hidden=true;
  for (const id of ['restart','leave','rejoin','next']) $(id).hidden=true;
  setBusy(false);
  notice(message);
}

function stateMessage() {
  if (!accepted && session?.role==='guest') return 'disconnected';
  if (!accepted && session?.role==='host') return snapshot?.guest?'hostDisconnected':'hostWaiting';
  if (!snapshot?.round) return session?.role==='host'?'ready':'guestWaiting';
  if (snapshot.round.answered.includes(session.character) && !snapshot.round.result) return 'waitAnswer';
  return null;
}

function renderPlayers() {
  const row=$('players');
  if (!snapshot || !session) {
    row.replaceChildren();
    return;
  }
  const round=snapshot.round;
  row.replaceChildren(...Duel.characters.map(character=>{
    const player=Quiz.element('div','','player-summary');
    const name=character===session.character ? text('me',names[character]) : names[character];
    const score=text('score',snapshot.scores[character]);
    const phase=round && !round.result ? ' · '+text(round.answered.includes(character)?'answered':'thinking') : '';
    player.append(Quiz.element('strong',name),Quiz.element('span',score+phase));
    return player;
  }));
}

function render() {
  if (!session) return;
  if (snapshot && lang!==snapshot.settings.lang) {
    lang=snapshot.settings.lang;
    $('room-language').value=lang;
    localize();
  }
  $('setup').hidden=true;
  $('room').hidden=false;
  const round=snapshot?.round;
  const hosting=session.role==='host';
  $('invite-box').hidden=!hosting;
  $('copy-invite').hidden=!hosting;
  $('lobby').hidden=Boolean(round)||!hosting;
  $('invite-code').textContent=displayCode(session.code);
  $('start-round').hidden=!hosting||!accepted||Boolean(round);
  $('card').hidden=!round;
  $('next').hidden=!round?.result;
  $('rejoin').hidden=hosting||accepted||busy;
  $('leave').hidden=false;
  $('restart').hidden=!hosting||!accepted||!round;
  renderPlayers();
  if (!round) return;

  const fresh=round.id!==lastRound;
  if (fresh) {
    lastRound=round.id;
    selection=session.role==='guest'?recoverSelection(round.id):null;
    paintedStory=null;
  }
  const word=$('word');
  word.textContent=round.word;
  word.lang=snapshot.settings.lang;
  $('card-head').dataset.lang=snapshot.settings.lang;
  $('card-head').dataset.initial=[...round.word][0];
  $('question').textContent=round.prompt;
  $('round-meta').textContent=text('round',round.number??round.id)+' · '+Quiz.difficulties[snapshot.settings.difficulty];
  const oldButtons=[...$('options').children];
  if (fresh || oldButtons.length!==round.options.length) {
    $('options').replaceChildren(...round.options.map((title,option)=>{
      const button=Quiz.element('button','','option');
      button.type='button';
      button.append(Quiz.element('span','ABCD'[option],'letter'),Quiz.element('span',title));
      button.addEventListener('click',()=>pick(round.id,option));
      return button;
    }));
  }
  const mine=round.result?.picks[session.character] ?? selection?.option;
  const locked=round.answered.includes(session.character)||selection?.id===round.id;
  for (const [index,button] of [...$('options').children].entries()) {
    button.disabled=Boolean(!accepted||locked||round.result);
    button.setAttribute('aria-pressed',String(mine===index));
    button.classList.toggle('correct',round.result?.correct===index);
    button.classList.toggle('wrong',Boolean(round.result&&mine===index&&round.result.correct!==index));
  }
  $('reveal').hidden=!round.result;
  $('next').disabled=!accepted;
  if (round.result) {
    const correct=mine===round.result.correct;
    $('round-result').textContent=correct?text('correct'):text('incorrect',round.options[round.result.correct]);
    $('round-result').classList.toggle('miss',!correct);
    if (paintedStory!==round.id) {
      paintedStory=round.id;
      const target=$('story');
      target.replaceChildren();
      const currentRoom=session;
      deckPromise.then(deck=>{
        if(session!==currentRoom || snapshot?.round?.id!==round.id) return;
        const original=deck.find(card=>card.id===round.cardId);
        if (original) Quiz.renderStory(Quiz.prepare(original,snapshot.settings.difficulty),target,lang);
      });
    }
  }
  if (fresh) word.focus({preventScroll:true});
}

function send(message) {
  if (!conn?.open) return false;
  try {conn.send(message);return true;} catch {return false;}
}

function sync() {
  snapshot=duel.snapshot();
  if (accepted) send({type:'state',snapshot});
  render();
  notice(stateMessage());
}

function validSnapshot(data,character) {
  if (!data || data.host!==Duel.other(character) || data.guest!==character ||
    !data.settings || !Duel.validSettings(data.settings) || !data.scores ||
    !Duel.characters.every(name=>Number.isSafeInteger(data.scores[name])&&data.scores[name]>=0)) return false;
  const r=data.round;
  const pick=value=>Number.isInteger(value)&&value>=0&&value<4;
  const short=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max;
  return r===null || Boolean(r && Number.isSafeInteger(r.id)&&r.id>0&&short(r.cardId,100)&&short(r.word,100)&&short(r.prompt,400)&&
    Array.isArray(r.options)&&r.options.length===4&&r.options.every(value=>short(value,150))&&
    Array.isArray(r.answered)&&r.answered.every(name=>Duel.characters.includes(name))&&r.answered.length<=2&&
    (r.result===null || (r.result&&r.result.picks&&pick(r.result.correct)&&Duel.characters.every(name=>pick(r.result.picks[name])))));
}

function guestMessage(message) {
  if (message?.type==='reject') {
    const allowed=['characterTaken','roomFull','version'];
    returnToSetup(allowed.includes(message.reason)?message.reason:'unavailable');
    return;
  }
  if (message?.type==='closed') {
    returnToSetup('roomClosed');
    return;
  }
  if ((message?.type!=='state' && message?.type!=='welcome') ||
    !validSnapshot(message.snapshot,session.character)) return;
  if (!accepted && message.type!=='welcome') return;
  if (snapshot?.round && (!message.snapshot.round || message.snapshot.round.id<snapshot.round.id)) return;
  clearTimeout(timer);
  if (!accepted) {
    const url=new URL(location.href);
    url.searchParams.set('room',displayCode(session.code));
    url.searchParams.set('seat',session.character);
    url.searchParams.set('lang',message.snapshot.settings.lang);
    history.replaceState(null,'',url);
  }
  accepted=true;
  snapshot=message.snapshot;
  setBusy(false);
  render();
  const waitingForAck=message.type==='welcome' && selection && selection.id===snapshot.round?.id &&
    !snapshot.round.answered.includes(session.character);
  if (waitingForAck) send({type:'answer',id:selection.id,option:selection.option});
  notice(waitingForAck?'waitAnswer':stateMessage());
}

function released(wire) {
  if (conn!==wire) return;
  conn=null;
  const wasAccepted=accepted;
  accepted=false;
  clearTimeout(timer);
  setBusy(false);
  if (!session) return;
  if(session.role==='guest' && !wasAccepted && !snapshot) returnToSetup('unavailable');
  else {
    render();
    notice(stateMessage());
  }
}

function refuse(wire,reason) {
  if (wire.open) {
    wire.send({type:'reject',reason});
    setTimeout(()=>wire.close(),250);
  } else {
    wire.on('open',()=>refuse(wire,reason));
  }
}

function listenHost(wire) {
  if (wire.label!==protocol) {
    refuse(wire,'version');
    return;
  }
  let verified=false;
  const handshake=setTimeout(()=>{if(!verified) wire.close();},10000);
  wire.on('data',message=>{
    if (!session || !message || typeof message!=='object') return;
    if (!verified) {
      if (message.type!=='hello') return;
      if (!Duel.characters.includes(message.character) || typeof message.token!=='string' ||
        !/^[a-f0-9-]{36}$/.test(message.token)) {
        refuse(wire,'version');
        return;
      }
      const reason=duel.join(message.character,message.token);
      if (reason) {
        refuse(wire,reason);
        return;
      }
      clearTimeout(handshake);
      const previous=conn;
      conn=wire;
      verified=true;
      accepted=true;
      if (previous && previous!==wire) previous.close();
      snapshot=duel.snapshot();
      send({type:'welcome',snapshot});
      render();
      notice(stateMessage());
    } else if (wire!==conn) {
      return;
    } else if (message.type==='answer' && duel.answer(Duel.other(session.character),message.id,message.option)) {
      sync();
    } else if (message.type==='next' && duel.next(message.id)) {
      sync();
    } else if (message.type==='leave') {
      if (duel.leave()) snapshot=duel.snapshot();
      wire.close();
      released(wire);
    }
  });
  for (const event of ['error','close']) wire.on(event,()=>{
    clearTimeout(handshake);
    released(wire);
  });
}

function connectGuest(thePeer) {
  const wire=thePeer.connect(protocol);
  conn=wire;
  wire.on('open',()=>{
    if(conn===wire) send({type:'hello',character:session.character,token:session.token});
  });
  wire.on('data',message=>{if(conn===wire) guestMessage(message);});
  for(const event of ['close','error']) wire.on(event,()=>released(wire));
}

function peerFailure(thePeer,error) {
  if (peer!==thePeer || !session) return;
  if (accepted && conn?.open) return;
  if (session.role==='guest' && snapshot) {
    clearConnection();
    setBusy(false);
    render();
    notice('disconnected');
    return;
  }
  returnToSetup(error?.type==='peer-unavailable'?'unavailable':'noNetwork');
}

async function openPeer() {
  const active=session;
  if (typeof mqtt==='undefined' || !window.isSecureContext) {
    returnToSetup('noNetwork');
    return;
  }
  setBusy(true);
  notice('connecting');
  if (active.role==='host') {
    const deck=await deckPromise;
    if(session!==active) return;
    if(!deck.some(card=>card.lang===active.settings.lang)) {
      returnToSetup('emptyDeck');
      return;
    }
    duel=Duel.create(active.character,active.settings,deck);
    snapshot=duel.snapshot();
  }
  try {
    const instance=RoomRelay.connect(active.code,active.role);
    peer=instance;
    timer=setTimeout(()=>peerFailure(instance,{type:'peer-unavailable'}),18000);
    instance.on('open',()=>{
      if(peer!==instance) return;
      if (active.role==='host') {
        clearTimeout(timer);
        setBusy(false);
        render();
        notice(stateMessage());
      } else connectGuest(instance);
    });
    if (active.role==='host') instance.on('connection',wire=>{
      if(peer===instance) listenHost(wire);
      else wire.close();
    });
    instance.on('error',error=>peerFailure(instance,error));

  } catch {
    returnToSetup('noNetwork');
  }
}

function guestToken(code) {
  const key=protocol+':'+code;
  try {
    let token=sessionStorage.getItem(key);
    if(!token) {
      token=newToken();
      sessionStorage.setItem(key,token);
    }
    return token;
  } catch {return newToken();}
}

function selectionKey() {
  return protocol+':answer:'+session.code+':'+session.token;
}

function recoverSelection(id) {
  try {
    const answer=JSON.parse(sessionStorage.getItem(selectionKey()));
    if (answer?.id===id && Number.isInteger(answer.option) && answer.option>=0 && answer.option<4) return answer;
  } catch {}
  return null;
}

function rememberSelection() {
  try {sessionStorage.setItem(selectionKey(),JSON.stringify(selection));} catch {}
}

function pick(id,option) {
  if (!accepted || snapshot?.round?.id!==id ||
    snapshot.round.answered.includes(session.character)||selection?.id===id) return;
  selection={id,option};
  if(session.role==='guest') rememberSelection();
  if(session.role==='host') {
    if(duel.answer(session.character,id,option)) sync();
  } else if (send({type:'answer',id,option})) {
    render();
    notice('waitAnswer');
  } else {
    selection=null;
    released(conn);
  }
}

function next() {
  const round=snapshot?.round;
  if (!accepted || !round?.result) return;
  if(session.role==='host') {
    if(duel.next(round.id)) sync();
  } else send({type:'next',id:round.id});
}

function invitedPlayer() {
  const code=normalizeCode(params.get('room')??'');
  if (!validCode(code)) return null;
  $('join-code').value=displayCode(code);
  const character=params.get('seat');
  if (!Duel.characters.includes(character)) return null;
  const portrait=$('characters').querySelector('[data-character="'+character+'"] .portrait');
  $('invite-character').append(portrait.cloneNode(true),Quiz.element('strong',names[character]));
  $('invited-room').textContent=displayCode(code);
  $('manual-setup').hidden=true;
  $('invite-form').hidden=false;
  return {character,code};
}

function joinRoom(character,code) {
  if (!character) {notice('chooseFirst');return;}
  if (!validCode(code)) {notice('badCode');return;}
  session={role:'guest',character,code,token:guestToken(code)};
  openPeer();
}

$('room-language').value=lang;
const invite=invitedPlayer();
$('invite-form').addEventListener('submit',event=>{
  event.preventDefault();
  if (!busy && invite) joinRoom(invite.character,invite.code);
});
localize();
$('room-language').addEventListener('change',event=>{
  lang=event.target.value;
  localize();
});
$('create-form').addEventListener('submit',event=>{
  event.preventDefault();
  if(busy) return;
  const character=selected();
  if(!character) {notice('chooseFirst');return;}
  const settings={lang:$('room-language').value,difficulty:$('room-difficulty').value};
  session={role:'host',character,code:uniqueCode(),settings};
  openPeer();
});
$('join-form').addEventListener('submit',event=>{
  event.preventDefault();
  if(busy) return;
  joinRoom(selected(),normalizeCode($('join-code').value));
});
$('copy-invite').addEventListener('click',async()=>{
  const url=new URL('./multiplayer.html',location.href);
  url.searchParams.set('room',displayCode(session.code));
  url.searchParams.set('seat',Duel.other(session.character));
  url.searchParams.set('lang',lang);
  try {
    await navigator.clipboard.writeText(url.href);
    notice('copied');
  } catch {notice('copyFailed');}
});
$('start-round').addEventListener('click',()=>{
  if(!accepted) return;
  if(duel.start()) sync();
  else if(!snapshot?.round) notice('emptyDeck');
});
$('rejoin').addEventListener('click',()=>{
  if(session?.role!=='guest'||accepted||busy) return;
  clearConnection();
  openPeer();
});
$('leave').addEventListener('click',()=>{
  if(session?.role==='host') send({type:'closed'});
  else send({type:'leave'});
  setTimeout(()=>returnToSetup(null),100);
});
$('restart').addEventListener('click',()=>{
  if (accepted && session?.role==='host' && duel.restart()) sync();
});
$('next').addEventListener('click',next);
Quiz.bindSwipe($('card'),()=>accepted&&Boolean(snapshot?.round?.result),next);

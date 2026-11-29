'use strict';

const Duel = (() => {
  const characters=['irem','burak'];
  const other=character=>characters.find(name=>name!==character);
  const validSettings=({lang,difficulty}={})=>['tr','en'].includes(lang) && ['easy','hard'].includes(difficulty);

  function create(host,settings,deck) {
    let guest=null;
    let scores={irem:0,burak:0};
    let queue=[], last=null, sequence=0, number=0, round=null;
    const lane=deck.filter(card=>card.lang===settings.lang && card.difficulty===settings.difficulty);
    const fallback=deck.filter(card=>card.lang===settings.lang);
    const pool=lane.length ? lane : fallback;

    function join(character,token) {
      if (character!==other(host)) return 'characterTaken';
      if (guest && guest.token!==token) return 'roomFull';
      guest={character,token};
      return null;
    }

    function leave() {
      if (round) return false;
      guest=null;
      return true;
    }

    function draw() {
      if (!queue.length) {
        queue=Quiz.shuffled(pool);
        if (queue.length>1 && queue.at(-1).id===last) {
          [queue[0],queue[queue.length-1]]=[queue.at(-1),queue[0]];
        }
      }
      const raw=queue.pop();
      if (!raw) return false;
      const card=Quiz.prepare(raw,settings.difficulty);
      const choices=Quiz.choicesFor(card,settings.lang);
      last=card.id;
      round={
        id:++sequence, number:++number, cardId:card.id, word:card.word, prompt:Quiz.question(card,settings.lang),
        options:choices.map(choice=>choice.title), correct:choices.findIndex(choice=>choice.value===card.answer),
        picks:{}, revealed:false
      };
      return true;
    }

    function start() {
      return !round && guest && draw();
    }

    function answer(character,id,option) {
      if (!round || round.id!==id || !characters.includes(character) ||
        Object.hasOwn(round.picks,character) || !Number.isInteger(option) || option<0 || option>3) return false;
      round.picks[character]=option;
      if (characters.every(name=>Object.hasOwn(round.picks,name))) {
        round.revealed=true;
        for(const name of characters) scores[name]+=Number(round.picks[name]===round.correct);
      }
      return true;
    }

    function next(id) {
      return round?.id===id && round.revealed && draw();
    }

    function restart() {
      if (!round || !guest) return false;
      scores={irem:0,burak:0};
      number=0;
      return draw();
    }

    function snapshot() {
      const shared=round && {
        id:round.id, number:round.number, cardId:round.cardId, word:round.word, prompt:round.prompt,
        options:[...round.options], answered:characters.filter(name=>Object.hasOwn(round.picks,name)),
        result:round.revealed ? {correct:round.correct,picks:{...round.picks}} : null
      };
      return {host,guest:guest?.character ?? null,settings:{...settings},scores:{...scores},round:shared};
    }

    return {join,leave,start,answer,next,restart,snapshot};
  }

  return {characters,other,validSettings,create};
})();

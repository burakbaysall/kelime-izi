const WordMeanings = (() => {
  let loaded;
  function load() {
    loaded??=fetch('./word-meanings.json?v=13')
      .then(response=>response.ok?response.json():{}).catch(()=>({}));
    return loaded;
  }

  async function get(card) {
    const entries=await load();
    return entries[card.lang+':'+Lexicon.key(card.word)]??{};
  }

  function reference(ref) {
    const [edition,revision,word,section]=ref;
    return 'https://'+edition+'.wiktionary.org/w/index.php?title='+encodeURIComponent(word)+
      '&oldid='+revision+'#'+encodeURIComponent(section);
  }

  return {get,load,reference};
})();

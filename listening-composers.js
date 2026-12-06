'use strict';

window.listeningComposer = (() => {
  const names = [
    ['Johann Sebastian Bach','j s bach','js bach','bach','巴赫'],
    ['Ludwig van Beethoven','beethoven','貝多芬','贝多芬'],
    ['Wolfgang Amadeus Mozart','w a mozart','mozart','莫札特','莫扎特'],
    ['Franz Joseph Haydn','joseph haydn','haydn','海頓','海顿'],
    ['Fryderyk Chopin','frédéric chopin','chopin','蕭邦','肖邦'],
    ['Franz Schubert','schubert','舒伯特'],
    ['Robert Schumann','r schumann','羅伯特·舒曼','罗伯特·舒曼'],
    ['Clara Schumann','c schumann','克拉拉·舒曼'],
    ['Johannes Brahms','brahms','布拉姆斯'],
    ['Franz Liszt','liszt','李斯特'],
    ['Edvard Grieg','grieg','葛利格','格里格'],
    ['Pyotr Ilyich Tchaikovsky','peter ilyich tchaikovsky','tchaikovsky','柴可夫斯基'],
    ['Sergei Rachmaninoff','sergei rachmaninov','rachmaninoff','rachmaninov','拉赫曼尼諾夫'],
    ['Dmitri Shostakovich','shostakovich','蕭士塔高維契','肖斯塔科维奇'],
    ['Sergei Prokofiev','prokofiev','普羅高菲夫','普罗科菲耶夫'],
    ['Maurice Ravel','ravel','拉威爾','拉威尔'],
    ['Claude Debussy','debussy','德布西','德彪西'],
    ['Richard Strauss','r strauss','理查·史特勞斯','理查·施特劳斯'],
    ['Camille Saint-Saëns','saint saens','聖桑','圣桑'],
    ['Felix Mendelssohn','mendelssohn','孟德爾頌','门德尔松'],
    ['Antonín Dvořák','dvořák','德弗札克','德沃夏克'],
    ['Antonio Vivaldi','vivaldi','韋瓦第','维瓦尔第'],
    ['George Frideric Handel','handel','韓德爾','亨德尔'],
    ['Johann Pachelbel','pachelbel','帕海貝爾','帕赫贝尔'],
    ['Béla Bartók','bartók','巴爾托克','巴托克'],
    ['Igor Stravinsky','stravinsky','史特拉汶斯基','斯特拉文斯基']
  ];
  const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const aliases=new Map(names.flatMap(row=>row.map(alias=>[normalize(alias),row[0]])));
  const distinctive=[
    [/\bBWV\s*\d/i,'Johann Sebastian Bach'],
    [/\bKV\s*\d/i,'Wolfgang Amadeus Mozart'],
    [/\bHob\.\s*[IVX]+/i,'Franz Joseph Haydn'],
    [/\bRV\s*\d/i,'Antonio Vivaldi'],
    [/\bpiano concerto (?:no\.?\s*)?1 in c minor\b.*\bop\.?\s*35\b/i,'Dmitri Shostakovich']
  ];

  function identify(track){
    if(track.composer?.trim())return {name:track.composer.trim(),automatic:false};
    if(track.composerOverride)return null;
    const credited=track.artists?.[0]?.trim();
    if(credited)return {name:credited,automatic:true};
    const texts=[track.work,track.name,track.album].filter(value=>typeof value==='string');
    for(const title of texts){
      const prefix=title.match(/^([^:：·]{1,60})\s*[:：·]/u)?.[1];
      const name=prefix&&aliases.get(normalize(prefix));
      if(name)return {name,automatic:true};
      const match=distinctive.find(([pattern])=>pattern.test(title));
      if(match)return {name:match[1],automatic:true};
    }
    return null;
  }
  return {identify};
})();

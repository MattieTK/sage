// A comparison phrase for two screens. Only a signed-in person can approve it.
// 128 short, distinct words, so each random byte supplies seven bits.
const words = `
acorn amber apple apron arrow atlas badge baker
bamboo beach berry bird bloom boat book bread
brick brush cable camel candle canoe carrot castle
cedar chair cherry clock cloud clover coast comet
coral crane crown daisy dance dawn delta drum
eagle earth elm ember fern field fish flame
flute forest fox frog garden gate glass grape
grass green guitar harbor hawk hill honey horse
island ivory jacket kite lake lamp leaf lemon
lily lion lotus maple melon mint moon mouse
nest ocean olive orange otter owl panda paper
peach pearl piano pilot pine plum pond poppy
rabbit rain raven river robin rock rose ruby
sail shell silver sky snake snow solar star
stone storm sun table tiger toast train tree
tulip turtle valley violet water whale wind zebra
`.trim().split(/\s+/);

export function accessWords() {
  const phrase = new Set<string>();
  while (phrase.size < 5) {
    for (const n of crypto.getRandomValues(new Uint8Array(5 - phrase.size))) phrase.add(words[n & 127]);
  }
  return [...phrase].join(' ');
}

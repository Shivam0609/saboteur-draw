/** Word bank. The Saboteur is told only the category. */
export const WORD_BANK: Readonly<Record<string, readonly string[]>> = {
  Animals: [
    "elephant", "penguin", "giraffe", "octopus", "kangaroo", "dolphin",
    "crocodile", "butterfly", "flamingo", "hedgehog", "squirrel", "jellyfish",
  ],
  Food: [
    "pizza", "hamburger", "pancake", "sushi", "spaghetti", "popcorn",
    "pineapple", "doughnut", "taco", "cupcake", "watermelon", "sandwich",
  ],
  "Around the house": [
    "toothbrush", "umbrella", "bookshelf", "refrigerator", "lamp", "scissors",
    "curtain", "ladder", "teapot", "mirror", "backpack", "vacuum cleaner",
  ],
  Transport: [
    "bicycle", "helicopter", "submarine", "skateboard", "rocket", "tractor",
    "hot air balloon", "ambulance", "sailboat", "train", "scooter", "tram",
  ],
  "Places and landmarks": [
    "lighthouse", "pyramid", "castle", "windmill", "volcano", "igloo",
    "bridge", "waterfall", "airport", "campsite", "treehouse", "desert",
  ],
  "Sports and hobbies": [
    "surfing", "archery", "chess", "bowling", "fishing", "juggling",
    "karate", "skiing", "yoga", "knitting", "gardening", "photography",
  ],
  "Tech and the cloud": [
    "server rack", "keyboard", "robot", "satellite", "padlock", "router",
    "headphones", "smartphone", "cloud", "database", "drone", "laptop",
  ],
  "Fantasy and spooky": [
    "dragon", "wizard", "ghost", "vampire", "unicorn", "mermaid",
    "treasure chest", "haunted house", "zombie", "witch", "pirate", "alien",
  ],
};

export interface WordChoice {
  category: string;
  word: string;
}

/** Picks a random category and word using the supplied random source. */
export function pickWord(random: () => number = Math.random): WordChoice {
  const categories = Object.keys(WORD_BANK);
  const category = categories[Math.floor(random() * categories.length)];
  const words = category === undefined ? undefined : WORD_BANK[category];
  if (category === undefined || words === undefined || words.length === 0) {
    throw new Error("Word bank is empty");
  }
  const word = words[Math.floor(random() * words.length)];
  if (word === undefined) {
    throw new Error(`Category ${category} has no words`);
  }
  return { category, word };
}

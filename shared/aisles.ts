export const AISLES = ['Fruit and vegetables', 'Bread', 'Meat and fish', 'Dairy', 'Pantry', 'Frozen', 'Drinks', 'Household', 'Other'] as const;
export type Aisle = (typeof AISLES)[number];

const WORDS: Record<Exclude<Aisle, 'Other'>, string> = {
  'Fruit and vegetables': 'apple avocado banana beetroot berries berry broccoli cabbage carrot cauliflower courgette cucumber dill garlic grape herb kiwi leek lemon lettuce lime mango mushroom onion orange parsley pear pepper potato salad spinach tomato zucchini',
  Bread: 'bagel baguette bread bun croissant roll tortilla',
  'Meat and fish': 'bacon beef chicken cod fish ham meat mince pork prawn salmon sausage shrimp steak tuna turkey',
  Dairy: 'butter cheese cream egg feta kefir margarine milk mozzarella quark yoghurt yogurt',
  Pantry: 'bean cereal chocolate cocoa curry flour honey jam ketchup lentil muesli mustard noodle nut oat oil pasta rice salt sauce soup spaghetti spice stock sugar taco vinegar yeast',
  Frozen: 'frozen icecream',
  Drinks: 'beer coffee cola juice lemonade soda tea water wine',
  Household: 'battery batteries bulb candle cleaner detergent diaper foil napkin nappy shampoo soap sponge tissue toothbrush toothpaste',
};
const BY_WORD = new Map(Object.entries(WORDS).flatMap(([aisle, words]) => words.split(' ').map((w) => [w, aisle as Aisle] as const)));

/** A first guess from the name. What people choose themselves is remembered and used instead. */
export function guessAisle(title: string): Aisle {
  const words = title.toLowerCase().replace('ice cream', 'icecream').split(/[^\p{L}]+/u).filter(Boolean);
  if (words.includes('frozen')) return 'Frozen';
  // The last word usually says what the thing is: orange juice is a drink.
  for (const word of words.reverse()) {
    const hit = BY_WORD.get(word) ?? BY_WORD.get(word.replace(/s$/, '')) ?? BY_WORD.get(word.replace(/es$/, ''));
    if (hit) return hit;
  }
  return 'Other';
}

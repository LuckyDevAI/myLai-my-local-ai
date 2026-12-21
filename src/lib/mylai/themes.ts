/** Gemello AGI brand palettes, adapted to myLai's readable local-engine interface. */
export const THEMES = [
  { id: "light", name: "", emoji: "☀️", swatch: "oklch(0.97 0.006 240)" },
  { id: "dark", name: "", emoji: "🌙", swatch: "oklch(0.79 0.13 222)" },
  { id: "xmas", name: "", emoji: "🎄", swatch: "oklch(0.66 0.21 18)" },
  { id: "scuderia", name: "Scuderia", emoji: "🔴", swatch: "hsl(0 100% 50%)" },
  { id: "gold", name: "Royal Gold", emoji: "✨", swatch: "hsl(45 100% 50%)" },
  { id: "rainbow", name: "Rainbow", emoji: "🌈", swatch: "linear-gradient(135deg, #ff0000, #ff8000, #ffff00, #00cc00, #00aaff, #0000ff)" },
  { id: "platis", name: "Platis Gialos", emoji: "🏖️", swatch: "hsl(60 100% 49%)" },
  { id: "pink", name: "Maddalena Beach", emoji: "🌸", swatch: "hsl(330 80% 75%)" },
  { id: "earth", name: "Green Earth", emoji: "🌍", swatch: "hsl(120 100% 20%)" },
  { id: "emerald", name: "Emerald", emoji: "🌿", swatch: "hsl(160 100% 40%)" },
  { id: "coffee", name: "Coffee Break", emoji: "☕", swatch: "hsl(14 68% 37%)" },
  { id: "sky", name: "Blue Topaz", emoji: "💎", swatch: "hsl(200 100% 50%)" },
  { id: "bw", name: "Black & White", emoji: "⚪", swatch: "hsl(0 0% 100%)" },
  { id: "mobile", name: "Mobile OS", emoji: "📱", swatch: "hsl(213 94% 48%)" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
export const THEME_IDS: ThemeId[] = THEMES.map((theme) => theme.id);
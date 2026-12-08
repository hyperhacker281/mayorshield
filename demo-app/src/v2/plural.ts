/** Czech / English plural forms for comment counts (UX-05). */
export function commentsLabel(n: number, lang: "cs" | "en"): string {
  if (lang === "en") return n === 1 ? "1 comment" : `${n} comments`;
  const abs = Math.abs(n);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (abs === 1) return "1 komentář";
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return `${n} komentáře`;
  return `${n} komentářů`;
}

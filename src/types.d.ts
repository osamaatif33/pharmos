declare module 'arabic-persian-reshaper' {
  const mod: { ArabicShaper: { convertArabic(text: string): string }; PersianShaper: { convertPersian(text: string): string } };
  export default mod;
}

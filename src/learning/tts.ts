/** English pronunciation through the browser's speech synthesis (Windows ships offline English voices). */
let voice: SpeechSynthesisVoice | null = null;
export let ttsEnabled = true;
export const setTtsEnabled = (v: boolean) => { ttsEnabled = v; };

function pickVoice() {
  const voices = speechSynthesis.getVoices();
  voice =
    voices.find((v) => v.lang === 'en-US' && /Aria|Jenny|Guy|Natural/i.test(v.name)) ??
    voices.find((v) => v.lang === 'en-US') ??
    voices.find((v) => v.lang.startsWith('en')) ??
    null;
}
if (typeof speechSynthesis !== 'undefined') {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}

export function speak(text: string, rate = 0.92, force = false) {
  if ((!ttsEnabled && !force) || typeof speechSynthesis === 'undefined') return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.lang = 'en-US';
  u.rate = rate;
  speechSynthesis.speak(u);
}

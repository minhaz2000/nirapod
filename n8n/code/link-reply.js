// Reply after Nirapod's link route answered (or for /stop and anything else).
const out = [];
for (const item of $input.all()) {
  const j = item.json;
  let chatId = j.chatId;
  let text;
  if (j.mode === 'stop') {
    text =
      'ঠিক আছে। Nirapod সতর্কবার্তা পুরোপুরি বন্ধ করতে এই বটটি Block করুন (Telegram আর কোনো বার্তা পৌঁছাবে না), আর যিনি আপনাকে যুক্ত করেছেন তাঁকে Nirapod থেকে আপনাকে সরাতে বলুন।\n' +
      'OK. To stop Nirapod alerts completely, block this bot (Telegram will not deliver any more messages), and ask the person who added you to remove you in Nirapod.';
  } else if (j.mode === 'help') {
    text =
      'এই বট শুধু Nirapod-এর সতর্কবার্তা পাঠায়। যুক্ত হতে পরিবারের সদস্যের ফোনে দেখানো লিংকটি খুলুন।\n' +
      'This bot only sends Nirapod alerts. To join, open the link shown on your family member\'s phone.';
  } else {
    // HTTP Request node output (full response): { statusCode, body }
    chatId = $('Parse command').first().json.chatId;
    const ok = j.statusCode === 200 && j.body && j.body.ok;
    const name = ok ? String(j.body.displayName || 'Nirapod').slice(0, 40) : '';
    if (ok && j.body.locale === 'en') text = `You will now get ${name}'s Nirapod alerts.\nআপনি এখন ${name}-এর Nirapod সতর্কবার্তা পাবেন।`;
    else if (ok) text = `আপনি এখন ${name}-এর Nirapod সতর্কবার্তা পাবেন।\nYou will now get ${name}'s Nirapod alerts.`;
    else
      text =
        'এই লিংকটি আর কাজ করছে না (একবারই, ১০ মিনিট চলে)। নতুন লিংক চেয়ে নিন।\n' +
        'This link no longer works (it works once, for 10 minutes). Ask for a new one.';
  }
  out.push({ json: { chatId: String(chatId), text } });
}
return out;

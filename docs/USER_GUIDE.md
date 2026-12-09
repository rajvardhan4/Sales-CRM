# Sales Pipeline — Team Guide (Hinglish)

## Telecaller ke liye (roz ka kaam)
1. Phone par CRM kholo → Safari/Chrome menu se **"Add to Home Screen"** karo, ye app jaisa khulega.
2. **Today** tab kholo: jinka follow-up aaj due hai ya overdue hai, wo sab yahan dikhenge.
   Follow-ups khatam ho jayein toh **"Never contacted"** chuno aur upar wali leads (sabse zyada score) pehle call karo.
3. Lead kholo, **call** dabao. Phone lag jayega aur call ke baad "Log Activity" sheet apne aap khulegi.
4. Outcome chuno (No answer, Busy, Talked, Interested, Meeting booked, Not interested…), chahe toh note likho,
   aur **next follow-up** set karo (Tomorrow / In 3 days…). **Save** dabao.
   - Stage apne aap aage badh jayega (jaise Interested → Qualified).
5. WhatsApp karna ho toh **whatsapp** button dabao. Message bhejne ke baad "Message sent" log kar do.
6. Unassigned lead par kaam karoge toh wo apne aap tumhari ho jayegi.

## Manager ke liye
- **Home:** due follow-ups, kitni leads ko abhi tak contact nahi kiya, hot leads, pipeline, roz kitni nayi leads aayi.
- **Reports:** kaun sa ad / ad set / platform achhi leads la raha hai (sirf count nahi, qualified, meetings aur won bhi),
  aur kis caller ne kitni calls ki.
- **Settings → Import Leads:** Google Sheet se *File → Download → Microsoft Excel* karo aur yahan upload karo.
  Same file dobara upload karna safe hai, duplicate leads nahi banengi.
- **Settings → Team:** naye caller add karo. **Auto-assign** se unassigned leads callers mein baant do.
- **Leads → ⬇︎** se filter ki hui leads CSV mein export kar sakte ho.

## Ask AI (CRM ke andar)
**Ask AI** tab kholo aur Hindi / Hinglish / English mein seedha poochho:
- "Aaj kis kis ko call karna hai?" · "Kaunse hot leads ko abhi tak call nahi hua?"
- "Kal kitne leads aaye aur kitno ko call hua?" · "Is hafte team ne kitni calls ki?"

Jawab mein `#123` jaisa number dabao toh wo lead khul jayegi. Ask AI sirf **padh** sakta hai —
call log karna ya stage badalna lead screen se hi karo. Caller ko sirf apni aur unassigned leads ka jawab milega.

## Call recording (AI call review)
Phone (Android) mein **automatic call recording ON** rakho (Phone app → Settings → Call recording → Always).
Lead screen se **Call** dabao — call company SIM se jayegi aur phone khud record karega.
- **Automatic (recommended):** phone mein Autosync app recordings ko Google Drive par bhejta hai, aur worker PC
  unhe khud CRM mein daal deta hai — kuch upload nahi karna. Setup: Settings → Call Recording Setup →
  "Automatic setup" (ek baar admin karega). Personal calls (jinka number kisi lead par nahi) CRM save hi nahi karta.
- **Manual:** jab chaho manager/admin **Settings → Call Recordings → Upload** se recordings daal sakta hai
  (ek saath 20 files tak).
- File ke naam mein customer ka number hota hai, isliye CRM khud sahi lead se jod deta hai.
  Agar number nahi mila toh recording kholo → **Link to a lead…**
- Kuch minute mein transcript aata hai, phir AI batata hai: **Hot / Follow up / Not interested**, short summary,
  customer ki objections, next step — aur ye sab lead ki **History** mein likh deta hai, follow-up date ke saath.
- Sirf test karna hai? **Test only** on karke upload karo — lead par kuch nahi likha jayega.
- Admin: **Settings → Call Recording Setup** mein company ka calling number daalo (abhi apna, baad mein naya SIM —
  bas number badal do) aur transcription worker ka key banao.
- **AI verdict kaun deta hai:** same page par **AI verdict → Local AI (free)**. Worker PC par Ollama ka free AI
  verdict likhta hai — koi API key nahi, koi kharcha nahi. Team ko phone/laptop par kuch install nahi karna, sirf
  CRM website kholo. Review ke neeche likha hota hai "By local AI" ya "By Claude".

## Claude se baat karna
Settings → **Claude Connector** → token banao → jo config dikhega wo Claude Desktop mein paste karo.
Phir Claude se pooch sakte ho:
- "Is hafte kitni leads ko call kiya aur kitni ko message?"
- "Aaj mujhe kisko pehle call karna chahiye? Har lead ke liye ek opening line bhi do."
- "Kaun se ad se sabse achhi leads aa rahi hain?"
- "Lead 42 ki form answers padh kar batao ki ye serious hai ya nahi."
- "Lead 42 ko log karo: phone nahi uthaya, kal shaam 5 baje dobara call karna hai."

Claude wahi dekh sakta hai jo tum CRM mein dekh sakte ho. Token kisi ke saath share mat karna.

## Score kya hai?
0–100 ka number: **Hot ≥ 70, Warm 50–69, Cold < 50**. Ye in cheezon se banta hai: asli website hai ya nahi, business email hai ya nahi,
form mein problem detail mein likhi hai ya nahi, aur call par kya hua. Lead page par "Score" section mein har point ki wajah likhi hoti hai.

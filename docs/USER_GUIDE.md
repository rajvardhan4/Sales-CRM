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
- **Ek lead haath se:** Leads → neeche **+** → naam aur number → **Add**.
- **Settings → Import Leads:** Google Sheet se *File → Download → Microsoft Excel* karo aur yahan upload karo
  (file chunte hi check ho jati hai, phir **Import** dabao).
  Same file dobara upload karna safe hai, duplicate leads nahi banengi.
- **Settings → Team:** naye caller add karo. **Auto-assign** se unassigned leads callers mein baant do.
- **Leads → ⬇︎** se filter ki hui leads CSV mein export kar sakte ho.

## Delete karna (sirf admin) — wapas nahi aata
| Kya | Kahan |
|---|---|
| Ek lead | Lead kholo → sabse neeche **Delete Lead** |
| Poori sheet (campaign + uski leads) | Settings → Campaigns → **Edit** → **Delete Campaign and Its Leads** |
| Ek recording | Recording kholo → **Delete Recording** |
| Team member | Settings → Team & Access → member → **Delete Member** |
| Sab leads aur calls ek saath | Settings → **Delete All Leads & Calls** → `DELETE` likho |

Lead ke saath uski history aur call recordings bhi delete hoti hain. Pehle CSV export kar lena achha hai.

## Ask AI (CRM ke andar)
**Ask AI** tab kholo aur Hindi / Hinglish / English mein seedha poochho:
- "Aaj kis kis ko call karna hai?" · "Kaunse hot leads ko abhi tak call nahi hua?"
- "Kal kitne leads aaye aur kitno ko call hua?" · "Is hafte team ne kitni calls ki?"

Jawab mein `#123` jaisa number dabao toh wo lead khul jayegi. Ask AI sirf **padh** sakta hai —
call log karna ya stage badalna lead screen se hi karo. Caller ko sirf apni aur unassigned leads ka jawab milega.

## Call recording (AI call review)
Phone (Android) mein **automatic call recording ON** rakho (Phone app → Settings → Call recording → Always).
Lead screen se **Call** dabao — call company SIM se jayegi aur phone khud record karega.
- **Automatic (recommended):** phone mein Autosync app recordings ko company ke Google Drive folder
  ("Client Calls") mein bhejta hai, aur CRM khud har 2 minute mein wahan se nayi recordings utha leta hai —
  kuch upload nahi karna, koi PC nahi chahiye. Personal calls (jinka number kisi lead par nahi) CRM save hi nahi karta.
- **Har sales phone par ek baar (5 min):** (1) Phone app → Settings → Call recording → **Always**.
  (2) **Autosync for Google Drive** install karo, company Gmail se sign in. (3) Folder pair: phone ka call-recording
  folder → Drive ka **Client Calls** folder, "Upload only". (4) Settings → Apps → Autosync → Battery → **Unrestricted**.
  Lead ko hamesha **CRM ke Call button** se call karo. Tab number kisi bhi naam se save ho, recording sahi lead mein jayegi.
- **Manual:** jab chaho manager/admin **Settings → Call Recordings → Upload** se recordings daal sakta hai
  (ek saath 20 files tak).
- File ke naam mein customer ka number hota hai, isliye CRM khud sahi lead se jod deta hai.
  Agar number nahi mila toh recording kholo → **Link to a lead…**
- **Drive ki call contact ke naam se aayi** (file mein number nahi): admin **Settings → Call Recordings →
  Calls not linked to a lead → Choose Lead** se lead chune, transcript 1–2 minute mein aa jata hai.
  Ek baar chunne ke baad us contact ki agli calls apne aap usi lead mein jayengi.
- **Sab saved contacts ek saath (zaruri nahi, sirf extra):** phone → Contacts → Manage contacts → **Export** (.vcf) → wo file Drive folder
  "Client Calls" mein daal do. CRM naam se number nikal kar number se lead match karta hai. Naye contact save karo toh
  file dobara daalo. Personal contacts CRM mein save nahi hote. Ek hi naam ke do log hon toh lead khud chunni padegi.
- **Transcript Hinglish mein** aata hai (English baat English mein). Hindi wala dekhna ho toh **Original** dabao.
- **Calls not linked to a lead** (Call Recordings page): jin calls ki file mein number nahi hota. **Choose Lead** se jodo, ya dustbin se hata do (personal calls). File Google Drive mein rehti hai.
- Kuch minute mein transcript aata hai, phir AI batata hai: **Hot / Follow up / Not interested**, short summary,
  customer ki objections, next step — aur ye sab lead ki **History** mein likh deta hai, follow-up date ke saath.
- Sirf test karna hai? **Test only** on karke upload karo — lead par kuch nahi likha jayega.
- Admin (ek baar): **Settings → Call Recording Setup** → (1) **Google Drive folder** connect karo, (2) free
  **Groq key** daalo (console.groq.com), (3) company ka calling number daalo (abhi apna, baad mein naya SIM —
  bas number badal do). Bas — transcript aur AI verdict CRM server khud online AI se banata hai.
- Review ke neeche likha hota hai "By online AI (Groq)", "By local AI" ya "By Claude".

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
0–100 ka number: **Hot ≥ 70, Warm 50–69, Cold < 50** (admin ise **Settings → Hot, Warm & Cold** mein badal sakta hai, aur save se pehle dikhta hai ki kitni leads kahan jayengi). Ye in cheezon se banta hai: asli website hai ya nahi, business email hai ya nahi,
form mein problem detail mein likhi hai ya nahi, aur call par kya hua. Lead page par "Score" section mein har point ki wajah likhi hoti hai.

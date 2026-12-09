# Call recording — company number aur company Gmail par shift karna

Abhi (temporary) setup owner ke apne number aur apne Gmail par chal raha hai. Jab company ka SIM aur company ka
Gmail mil jaye, tab ye steps ek baar karo. Kul samay: lagbhag 30 minute. Purani recordings aur leads CRM mein
waise hi rahengi — kuch delete nahi hota.

> Kaun kare: CRM ka **admin** (Settings tab dikhta ho). Sales walo ko sirf step 5 (phone) karna hai.

---

## Step 1 — Company Gmail mein Drive folder banao (2 min)
1. Company Gmail se https://drive.google.com kholo.
2. **New → New folder** → naam: `Client Calls`.
3. Check karo ki Drive mein jagah ho (neeche "Storage" dekho). 15 GB free hota hai; ek call ≈ 1 MB/minute.

## Step 2 — Google Cloud key banao (5 min)
Company Gmail se hi karo (taaki sab company ke naam par rahe).
1. https://console.cloud.google.com/projectcreate → Project name `Sales CRM` → Organization **No organization** → **Create**.
   (Free trial / "Start free" mat dabao — card ki zarurat nahi, ye sab free hai.)
   Google 2-Step Verification on karne ko bole toh on kar do.
2. Upar project **Sales CRM** chuno → https://console.cloud.google.com/apis/library/drive.googleapis.com → **Enable**.
3. https://console.cloud.google.com/iam-admin/serviceaccounts → **Create service account** → naam `crm-reader` →
   **Create and close** (koi role mat do).
4. `crm-reader@...` par click → **Keys** → **Add key → Create new key → JSON → Create**.
   Ek `.json` file download hogi. Ye password jaisi hai: kisi ko mat bhejo, chat/email mein paste mat karo.
   Agar error aaye "key creation is disabled", toh project "No organization" mein nahi bana — dobara step 1.

## Step 3 — Folder ko robot email ke saath share karo (1 min)
1. Drive → `Client Calls` folder → **Share**.
2. Email daalo: `crm-reader@<project-id>.iam.gserviceaccount.com` (Cloud console mein service account ka email).
3. Role **Viewer** chuno, **Notify people** ka tick hata do → **Share**.
4. Folder kholo aur address bar se **link copy** karo.

## Step 4 — CRM mein badlo (2 min)
CRM → **Settings → Call Recording Setup**:
1. **1 · Google Drive folder** → **Change** → *Google key file* mein nayi `.json` file chuno → *Folder link* mein naya
   link → **Save**. Status mein "Done" aana chahiye.
2. **3 · Company calling number** → purana number hatao (ya rehne do agar wo bhi chalta rahega) → company SIM ka
   number daalo → **Save**.
3. **Groq key** (2 · Online AI key): company account se nayi key chahiye toh https://console.groq.com → API Keys →
   Create → hPanel mein `GROQ_API_KEY` badlo aur app restart karo (ya setup page par paste karo agar env mein nahi hai).
   Purani key console.groq.com par **delete** kar do.

## Step 5 — Har sales phone mein (5 min per phone)
Jis phone mein company SIM hai:
1. Phone app → Settings → **Call recording → Always** (Samsung: *Record calls automatically → All calls*).
   Pixel / Motorola / Nokia call record nahi karte — Samsung, Xiaomi/Redmi, Realme, Oppo, OnePlus chalte hain.
2. Play Store → **Autosync for Google Drive** → **company Gmail** se sign in.
   (Purane phone/Gmail wala pair hata do, warna calls purane folder mein jayengi.)
3. Folder pair banao: phone ka call-recording folder (Samsung: `Recordings/Call`, Xiaomi: `MIUI/sound_recorder/call_rec`)
   → Drive ka `Client Calls` folder. Sync method: **Upload only**.
4. Phone Settings → Apps → Autosync → Battery → **Unrestricted**.
5. Leads ko phone contacts mein save **mat** karo — file ke naam mein number aana chahiye.

## Step 6 — Test (5 min)
1. Company phone se kisi lead ko 1 minute call karo.
2. 3–5 minute baad CRM → **Call Recordings** mein call dikhni chahiye, aur lead ki History mein verdict.
3. Na aaye toh setup page par **Check Now** dabao aur jo error dikhe uska screenshot lo.

## Step 7 — Purana (temporary) setup band karo
1. Purane Gmail ke Drive mein `Client Calls` folder → Share → `crm-reader@...` (purana) hatao.
2. Purane Google Cloud project (Sales CRM) → IAM & Admin → Service accounts → `crm-reader` → Keys → purani key **delete**.
3. Purane phone mein Autosync ka pair hata do.

---

### Agar kuch na chale
| Dikkat | Kya karo |
|---|---|
| Setup page: "Folder not found" | Folder robot email ke saath share nahi hua — Step 3 |
| "Google Drive API" wala error | Step 2.2 — API enable karo (sahi project chuna ho) |
| Call aayi par "No lead" | Phone ne file ke naam mein number nahi dala (contact save hai?) — recording kholo → *Link to a lead* |
| "cannot read .amr files" | Phone ki recording setting mein format m4a/mp3 karo, ya us phone ke liye worker PC |
| "free limit reached" | Groq ki daily limit — CRM khud thodi der baad aage chalta hai |
| Drive full | Drive mein purani recordings delete karo — CRM mein copy alag rehti hai |

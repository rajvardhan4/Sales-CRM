# Company number aur company Gmail par setup — shuru se ant tak

Ye guide tab ke liye hai jab company ka SIM aur company ka Gmail mil jaye. Tab tak CRM owner ke apne number aur
apne Gmail par chalta hai. Kul samay: lagbhag 40 minute. **Naya build ya deploy nahi karna padta**, sab kuch CRM ki
Settings aur phone se badalta hai.

> Kaun kare: CRM ka **admin**. Sales walo ko sirf step 5 (phone) karna hai.

**Kaise chalta hai:** call → phone record karta hai → Autosync recording ko Google Drive mein daalta hai → CRM har
2 minute mein Drive dekhta hai → number se lead pehchanta hai → AI transcript aur summary banata hai → lead ki History.

**Pehle ye taiyar rakho**
| Cheez | Kahan se |
|---|---|
| Company SIM wala phone | Samsung, Xiaomi/Redmi, Realme, Oppo, OnePlus (Pixel / Motorola / Nokia record nahi karte) |
| Company Gmail | 5 GB+ khali jagah |
| CRM ka admin login | live site |
| Leads ki sheet | Google Sheet → File → Download → **Microsoft Excel** |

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

## Step 5 — Har sales phone mein (10 min per phone)
Samsung ke hisaab se likha hai; baaki phones mein naam thode alag honge.

**A. Call recording**
1. Phone app → ⋮ → Settings → **Record calls → Auto record calls → ON → All calls**.
2. Kisi ko 20 second ki call karo. My Files → **Recordings → Call** mein file dikhni chahiye
   (ye folder pehli recording ke baad hi banta hai; Xiaomi: `MIUI/sound_recorder/call_rec`).

**B. Autosync**
1. Purane phone/Gmail wala folder pair ho toh hata do, warna calls purane folder mein jayengi.
2. Play Store → **Autosync for Google Drive** (MetaCtrl) → **company Gmail** se sign in.
3. Phone Settings → search **All files access** → **Autosync → ON**. *Iske bina ek bhi file nahi jati.*
4. Autosync → **Synced folders** → folder pair:
   | Setting | Kya rakhna hai |
   |---|---|
   | Remote folder | `Client Calls` |
   | Local folder | `Recordings/Call` (app ka apna `DriveSyncFiles` **nahi**, poora Internal storage **nahi**) |
   | Sync method | **Upload only** (Two-way ya "Upload then delete" nahi) |
   | Instant upload | **ON** — warna 2 ghante tak lag sakte hain |
   | Folder pair enabled | ON |
5. Autosync → ⋮ → Settings: mobile data allow, battery limit sabse kam, Autosync interval sabse kam.
6. Phone Settings → Apps → Autosync → Battery **Unrestricted**, aur **Manage app if unused → OFF**.

**C. 3 rule (sabko batao)**
1. Lead ko hamesha **CRM ke Call button** se call karo — recording usi se lead pehchanti hai, chahe number contact mein save ho.
2. Lead **pehle CRM mein ho**, phir call karo. Normal SIM call karo, WhatsApp call record nahi hoti.
3. Speaker OFF, shaant jagah. Awaaz saaf nahi hogi toh AI "Unclear" likhega. Customer ko bata do ki call record hoti hai.

## Step 6 — Test (5 min)
1. CRM → **Leads → +** se ek test number add karo (contacts mein save na ho).
2. Company phone se us number par 1 minute saaf baat karo.
3. Autosync mein **🔄** dabao → Drive ke `Client Calls` mein file dikhni chahiye.
4. 3–5 minute baad CRM → **Call Recordings** aur lead ki **History** mein summary dikhni chahiye.
5. Na aaye toh Call Recording Setup page par **Check Now** dabao aur neeche ki table dekho.
6. Test lead kholo → sabse neeche **Delete Lead**.

## Step 7 — Saaf shuruaat (optional)
Purani test leads hata kar asli sheet daalni ho toh:
1. Zarurat ho toh pehle **Leads → ⬇︎** se CSV export kar lo. **Delete ke baad wapas nahi aata.**
2. **Settings → Delete All Leads & Calls** → `DELETE` likho → **Delete**.
   Team, settings, Google Drive aur keys waise hi rehte hain.
3. **Settings → Import Leads** → Excel file chuno → **Import**.
4. **Settings → Team & Access** → callers add karo → **Auto-assign**.

## Step 8 — Purana (temporary) setup band karo
1. Purane Gmail ke Drive mein `Client Calls` folder → Share → `crm-reader@...` (purana) hatao.
2. Purane Google Cloud project (Sales CRM) → IAM & Admin → Service accounts → `crm-reader` → Keys → purani key **delete**.
3. Purane phone mein Autosync ka pair hata do.

---

### Agar kuch na chale
| Dikkat | Kya karo |
|---|---|
| Setup page: "Folder not found" | Folder robot email ke saath share nahi hua — Step 3 |
| "Google Drive API" wala error | Step 2.2 — API enable karo (sahi project chuna ho) |
| "cannot read .amr files" | Phone ki recording setting mein format m4a/mp3 karo, ya us phone ke liye worker PC |
| "free limit reached" | Groq ki daily limit — CRM khud thodi der baad aage chalta hai |
| Drive mein file hi nahi aati | Step 5.B.3 (**All files access**), phir Autosync mein 🔄 → **Sync history** dekho |
| Drive mein der se aati hai | Step 5.B.4 (**Instant upload**) aur battery **Unrestricted** |
| Call contact ke naam se aayi | Phone contacts export (.vcf) Drive folder mein daalo, ya CRM → **Call Recordings → Calls not linked to a lead → Choose Lead** |
| Verdict "Unclear" | Awaaz saaf nahi thi — recording khud suno aur note likho |
| Drive full | Drive mein purani recordings delete karo — CRM mein copy alag rehti hai |

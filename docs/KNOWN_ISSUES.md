# Known Issues & Architectural Gotchas

ไฟล์นี้รวบรวมข้อผิดพลาดที่เคยเกิดขึ้น แนวทางการแก้ไข และ **ข้อห้าม** ในการเขียนโค้ด เพื่อป้องกันไม่ให้ AI ตัวใหม่หรือนักพัฒนาเผลอกลับไปใช้วิธีที่เคยพังมาแล้ว

---

## 1. การดึงวิดีโอจาก TikTok (TikTok Embed & Video Extraction)

**⚠️ ข้อห้าม (DO NOT):**
- **ห้าม** ใช้ Iframe ของ TikTok แบบ Official (`https://www.tiktok.com/embed/v2/...`) เด็ดขาด 
- สาเหตุ: ระบบของ TikTok จะตรวจจับการโหลดจากเว็บเราและส่ง Error `overload-protect triggered` กลับมา ทำให้ผู้ใช้ดูคลิปไม่ได้

**✅ วิธีที่ถูกต้อง (The Right Way):**
- ให้ใช้ Custom Component `<TikTokEmbed>` เท่านั้น ซึ่งจะไปเรียก `/api/video-url` ในการทำงาน
- ภายใน `/api/video-url`:
  1. **ต้อง** ทำการ Resolve Redirect ลิงก์ย่อ (`vt.tiktok.com`) ให้เป็นลิงก์เต็มก่อนเสมอ ไม่อย่างนั้น API จะอ่านลิงก์ไม่ออก
  2. **ต้อง** ตัด Query Parameters (เช่น `?is_from_webapp=1`) ออกก่อน (Clean URL) และต้องทำ `encodeURIComponent`
  3. **ต้อง** มีการทำ Auto Retry ทิ้งระยะเวลา 1.2 วินาที หาก API (tikwm) ตอบกลับมาว่า `code: -1` (Free Api Limit: 1 request/second) เพื่อไม่ให้ระบบโยนภาระไปให้ `yt-dlp` ซึ่งมักจะติด CAPTCHA และค้างจน Timeout (IP Rate Limited)

---

## 2. การดึงข้อมูล (Scraping) แบบ Auto-Scroll จาก YouTube (Chrome Extension)

**⚠️ ข้อห้าม (DO NOT):**
- **ห้าม** เช็คจุดสิ้นสุดหน้าเว็บ (End of Page) ด้วยการเทียบความสูง `currentHeight === previousHeight` เด็ดขาด
  - สาเหตุ: YouTube ใช้เทคนิค **Virtual DOM** ในการเรนเดอร์ Playlist มันจะจำกัดความสูง `scrollHeight` ให้คงที่เสมอ โดยใช้วิธีขยับ Padding ด้านบนแทน การเช็คความสูงจะทำให้ระบบนึกว่าเลื่อนสุดแล้วและหยุดทำงานตั้งแต่ 100 คลิปแรก
- **ห้าม** ลบ `img.src` ระหว่างการดึงข้อมูลเพื่อประหยัดแรม (GC Cleanup)
  - สาเหตุ: การลบรูปภาพจะทำให้โครงสร้าง Grid ของ YouTube ยุบตัวลง (ความสูงกลายเป็น 0) ทำให้ Scrollbar กระเด้งกลับไปบนสุดทันที และทำให้ระบบ Infinite Scroll พัง
- **ห้าม** เลื่อนจอด้วยคำสั่ง `scrollIntoView()` ในหน้าเว็บที่มี Virtual DOM
  - สาเหตุ: เบราว์เซอร์จะคำนวณพิกัดผิดพลาดเมื่อ Element ถูก Recycle ทำให้หน้าเว็บกระตุกและดีดกลับไปบนสุด

**✅ วิธีที่ถูกต้อง (The Right Way):**
- **การเลื่อนจอ:** ห้ามทึกทักเอาเองว่า `window` คือตัวเลื่อนจอ (เพราะบาง Layout ล็อค Sidebar ซ้ายไว้) ให้ใช้การค้นหากล่องที่ Scroll ได้ทั้งหมดผ่าน CSS แทน:
  ```javascript
  document.querySelectorAll('*').forEach(el => {
    if (el.scrollHeight > el.clientHeight && ['auto', 'scroll', 'overlay'].includes(window.getComputedStyle(el).overflowY)) {
      el.scrollBy(0, 3000);
    }
  });
  ```
- **การเช็คจุดสิ้นสุด:** ให้เช็คจาก **"จำนวนข้อมูลใหม่ที่ดึงได้ (New Items Extracted)"** ถ้าเจอ 0 ชิ้นติดต่อกัน 10 ครั้ง แปลว่าถึงก้นบึ้งของหน้าเว็บแล้วจริงๆ
- **ตัวเลือก Selector:** YouTube ทำการอัปเดตสถาปัตยกรรมเป็น WebComponents บ่อยมาก (ล่าสุดใช้ `yt-lockup-view-model` และ `.ytLockupMetadataViewModelTitle`) การดึงข้อมูลควรใช้ Selector ที่ยืดหยุ่น เช่น `a[href*="/watch"]` เป็นหลัก แล้วจึงค่อยเดินหา Parent Node ด้วย `closest('yt-lockup-view-model, ytd-playlist-video-renderer')` เพื่อดึงรูปปก

---

## 3. การ Geocoding สถานที่ที่เป็น Placeholder (Placeholder Geocoding Hallucination)

**⚠️ ข้อห้าม (DO NOT):**
- **ห้าม** นำชื่อสถานที่ที่เป็น Placeholder เช่น `"ไม่พบชื่อสถานที่"`, `"Unknown"`, หรือค่าว่าง ไปยิงค้นหากับ Google Places API / Google Maps Geocoding API เด็ดขาด
- สาเหตุ: Google Places API ใช้ระบบ Fuzzy Semantic Search หากส่ง `"ไม่พบชื่อสถานที่ Thailand"` ไปค้นหา Google จะไม่ตอบว่าไม่พบ แต่จะสุ่มหยิบแลนด์มาร์ก/สถานที่ท่องเที่ยวสำคัญมาแทน (เช่น *"ส่วนที่แคบที่สุดในประเทศไทย"*, *"วนอุทยานพนมสวาย"*, *"หลักเขตชายแดนไทย-มาเลเซีย"*) และนำพิกัดจริงของจุดนั้นมาบันทึกทับคลิปอาหาร/คลิปทั่วไป ทำให้หมุดไปโผล่ผิดที่นับร้อยรายการ

**✅ วิธีที่ถูกต้อง (The Right Way):**
- ใน `src/lib/inngest/functions.ts` และสคริปต์ Geocoding ทุกตัว ต้องมี Guardrail ดักก่อนเสมอ:
  ```typescript
  const nameTrimmed = (p.name || '').trim();
  if (!nameTrimmed || nameTrimmed === 'ไม่พบชื่อสถานที่' || p.type === 'Unknown' || nameTrimmed.toLowerCase() === 'unknown') {
    return {
      ...p,
      name: 'ไม่พบชื่อสถานที่',
      type: 'Unknown',
      lat: null,
      lng: null,
      place_id: 'failed_geocoding'
    };
  }
  ```
- หากเป็น Placeholder ให้ข้ามการยิง API ทันที และคืนค่า `lat: null, lng: null` เพื่อให้ UI จัดการแสดงผลเป็น "⚠️ หาพิกัดไม่พบ" แทนการปักหมุดมั่ว

---

## 4. การจัดการพิกัดเริ่มต้นและ Geolocation ใน Map View (Map View Initial Coordinates & Auto-Locate)

**⚠️ ข้อห้าม (DO NOT):**
- **ห้าม** ตั้งค่า `setSelectedPin(allLocations[0])` หรือกำหนด `center` ของ `MapContainer` ผูกติดกับหมุดแรกของฐานข้อมูล
  - สาเหตุ: ผู้ใช้เปิดแท็บ Map View เข้ามาเพื่อดูว่ามีสถานที่ใดอยู่ใกล้ตัวตนเองในปัจจุบัน การบังคับเลือกหมุดแรกจะทำให้แผนที่บินไปสถานที่แรกใน DB ตลอดเวลา (เช่น โคราช หรือ เชียงใหม่) และกล่องการ์ดด้านข้างจะแสดงสถานที่ไกลตัวผิดบริบท
- **ห้าม** ยิง `alert()` แจ้ง error ของ Geolocation ตอน auto-locate ขณะเปิดหน้าเว็บ/แท็บ
  - สาเหตุ: หากเครื่องปิด GPS, เบราว์เซอร์ยังไม่ได้ให้สิทธิ์, หรือเปิดบน HTTP จะมี Popup alert เด้งบล็อกหน้าจอทันทีที่เปิดแท็บ สร้าง UX ที่แย่มาก (ควร alert เฉพาะตอนที่ผู้ใช้เอานิ้วไปกดปุ่มด้วยตัวเองเท่านั้น)
- **ห้าม** วาด `L.circle` หรือ Layer บนแผนที่โดยไม่เก็บ Reference ไว้เคลียร์
  - สาเหตุ: การเรียก `.addTo(map)` ทุกครั้งที่กดปุ่มหาตำแหน่ง จะทำให้เกิด Layer ซ้อนทับกันไปเรื่อยๆ (Memory/Layer Leak)
- **ห้าม** ปล่อยให้ `targetMapLocation` ในหน้าหลัก (`page.tsx`) ค้างค่าเดิมไว้เมื่อผู้ใช้คลิกแท็บ Map View ผ่านแถบเมนูด้านบน (Navbar)

**✅ วิธีที่ถูกต้อง (The Right Way):**
- **Auto-Locate with Silent Fallback:** เมื่อเปิดแท็บ Map ให้รัน `autoLocate(isManual: false)` ทันที หากได้พิกัดให้ `flyTo` ไปที่ตำแหน่งปัจจุบัน แต่หากไม่สำเร็จให้คงพิกัดภาพรวมไว้เงียบๆ โดยไม่เด้ง alert
- **Zero-Jump Render ด้วย `sessionStorage`:** เมื่อหาตำแหน่งสำเร็จ ให้บันทึก `{ lat, lng }` ลง `sessionStorage.setItem('focus_user_last_location', ...)` เพื่อให้การเปิดแท็บ Map ในครั้งถัดไป เริ่มต้นเรนเดอร์แผนที่ตรงจุดเดิมทันที ไม่ต้องกระตุกเด้งไปกรุงเทพฯ ก่อน
- **Dual-Indicator Marker (Google Maps Style):** วาดทั้งวงรัศมีความแม่นยำ (`L.circle`) และจุดกึ่งกลางที่ชัดเจน (`L.circleMarker` จุดสีครามขอบขาว) โดยเก็บใน `userLayersRef` เพื่อสั่ง `removeLayer` ตัวเก่าออกก่อนวาดใหม่เสมอ
- **Navbar Tab Reset:** เมื่อผู้ใช้กดคลิกแท็บ "Map View" ใน `<Navigation>` ให้รีเซ็ต `targetMapLocation` เป็น `null` เสมอ เพื่อให้ระบบเข้าสู่โหมด Current Location ตามที่ผู้ใช้คาดหวัง

---

## 5. Supabase Free Tier Auto-Pause (ข้อมูลขึ้น 0 Saved / Import ไม่เข้าคิว)

**อาการที่พบ (เหตุการณ์ 2026-11-23):**
- หน้าเว็บแสดง `0 Saved` และป้าย `AI พร้อม` เนื่องจาก `/api/queue-status` ใช้ `count ?? 0` เมื่อ Supabase JS client เชื่อมต่อไม่ได้ (ไม่ได้ throw error)
- Log บน VPS (`pm2 logs focus-web --err`) แสดง `getaddrinfo ENOTFOUND yiqwtpcfibtnchvwfdgg.supabase.co`
- การกด Import จาก Chrome Extension (`POST /api/ingest`) จะ log `0 new (queued to Inngest)` และไม่ส่งงานต่อเข้า Inngest/Gemini ทำให้เครดิต Gemini ไม่ถูกใช้งาน

**สาเหตุ:**
- Supabase Free Tier จะ **Auto-Pause** โปรเจกต์อัตโนมัติเมื่อไม่มีการใช้งานเกิน 7 วัน และปิด DNS ชั่วคราว (ข้อมูลไม่ได้หาย เก็บอยู่ใน Snapshot)

**⚠️ ข้อควรระวังระหว่างกู้คืน (DO NOT):**
- **ห้าม** ตกใจหรือสร้างตาราง/รีเซ็ตฐานข้อมูลใหม่ทันทีหลังกด **Restore project** ใน Supabase Dashboard
- ระหว่างระบบกำลัง Restore (ใช้เวลา 2–5 นาที) จะพบ `HTTP 521` และช่วงสั้นๆ ที่ PostgREST ตอบ `404 PGRST205` (`Could not find the table 'public.saved_items' in the schema cache`) ก่อนที่ข้อมูลทั้งหมดจะโหลดเสร็จสมบูรณ์ ให้รอ 1–2 นาทีแล้วเช็ค `/api/queue-status` ใหม่
- รายการที่กด Import ระหว่างที่ Supabase ถูก Pause จะไม่ถูกบันทึกลง DB ต้องกด Sync ใหม่จาก Chrome Extension หลัง DB กลับมา Active

**✅ วิธีป้องกันถาวร (ติดตั้งแล้วบน VPS 2026-11-23):**
- ตั้ง `crontab` บน VPS (`0 2,14 * * *` = 09:00 และ 21:00 น. เวลาไทย) รัน `/root/supabase-keepalive.sh` เพื่อยิง `GET /rest/v1/saved_items?select=id&limit=1` ไปที่ Supabase ทุก 12 ชั่วโมง
- อ่านค่า Env จาก `/root/focus-favorite-webapp/.env.local` โดยไม่ hardcode key และจำกัดขนาด log ไว้ที่ 100 บรรทัดล่าสุดใน `/var/log/supabase-keepalive.log`

---

## 6. การใช้งาน Antigravity CLI (`agy`) แทน Gemini API (`src/lib/ai/agy-cli.ts`)

**⚠️ ข้อห้าม (DO NOT):**
- **ห้าม** ทำ Auto-Fallback จาก `agy-cli` ไปหา Gemini API เมื่อโควตาหมด, สิทธิ์ OAuth หลุด, หรือ `agy` ล่ม — นโยบายของผู้ใช้คือให้แจ้งเตือนบน UI และหยุดคิวชั่วคราวด้วย Circuit Breaker เพื่อป้องกันการกินเครดิต API Key โดยไม่ตั้งใจ
- **ห้าม** ใส่ `--dangerously-skip-permissions` หรือรัน `agy -p` โดยมี `cwd` เป็นโฟลเดอร์โปรเจกต์ตรงๆ — แคปชั่นจากโซเชียลมีเดียอาจมี Prompt Injection หลอกให้ agent อ่าน/แก้ไฟล์ repo ได้
- **ห้าม** ใช้ `agy` CLI แทน `gemini-embedding-2` สำหรับ Semantic Search — `agy` ไม่มีคำสั่งสร้าง Embedding และข้อมูลเดิมใน Supabase 10,400+ รายการถูก embed ด้วย `gemini-embedding-2` (768-dim)
- **ห้าม** parse ผลลัพธ์ `agy models` ด้วย `\s{2,}` อย่างเดียว — เมื่อถูกเรียกแบบ piped (non-TTY) `agy models` คั่น `<id>` และ `<label>` ด้วย **tab (`\t`)**
- **ห้าม** import ไฟล์ใน `src/lib/ai/*` จาก Client Component (`'use client'`) เพราะใช้ `child_process` และ `fs`

**✅ วิธีที่ถูกต้อง (The Right Way):**
- รัน `agy -p` ในโฟลเดอร์ว่างแยกต่างหาก (`$TMPDIR/focus-agy-sandbox`) พร้อม `--disable-slash-commands`, `--output-format json`, และ `--json-schema` แล้ว validate ซ้ำด้วย Zod เสมอ
- parse `agy models` ด้วย regex `(?:\t+|\s{2,})` และตัด ANSI escape codes + แยก `\r`/`\n`
- เปิด `autoCleanConversation: true` เพื่อให้ระบบลบ `conversation_id` ของงาน batch แต่ละชิ้นด้วย `agy conversations clean --yes <id>` ทันทีหลังรันเสร็จ (ป้องกันดิสก์ Mac เต็ม)
- เก็บการตั้งค่าใน `.local/llm-settings.json` (gitignored) และ default เป็น `agy-cli` เฉพาะเครื่องที่พบ binary `agy` เท่านั้น (VPS ที่ไม่มี `agy` จะยังคงใช้ `gemini-api` ปลอดภัย)

---

## 7. ลำดับรายการใน Feed กลับหัวหลัง Sync All (`chrome-extension/content.js` + `/api/ingest`)

**อาการที่พบ (เหตุการณ์ 2026-12-31):**
- หลังรัน "Sync All From Scratch" รอบ 30 ธ.ค. (2,373 รายการ) เปิดหน้า Feed แล้วเจอ Text/Image Post กองอยู่ด้านบนถึง 198/200 รายการ (วิดีโอตัวแรกตกไปอยู่อันดับที่ 99)

**สาเหตุ:**
- หน้า Feed เรียงตาม `created_at DESC` ซึ่งเดิม `/api/ingest` ตั้งเป็น `new Date().toISOString()` (เวลาตอน batch ไปถึงเซิร์ฟเวอร์)
- ตอน Sync All ตัว Extension เลื่อนจาก **บน→ล่าง** แล้วแบ่งส่งทีละ 100 รายการ ทำให้ batch แรก (รายการบนสุดของ Facebook Saved ที่มีวิดีโอ ~95%) ได้เวลาเก่ากว่า ส่วน batch ท้ายๆ (ช่วงล่างที่มีโพสต์ ~99%) ได้เวลาใหม่กว่า จึงกลับหัวขึ้นไปอยู่บนสุดของ Feed

**✅ วิธีที่ถูกต้อง (แก้แล้ว 2026-12-31):**
- ใน `chrome-extension/content.js` (`autoScrollAndExtract`): แนบ `client_created_at = new Date(syncStartedAt - itemOrderIndex * 100).toISOString()` ให้ทุกรายการเพื่อรักษาลำดับบน→ล่างข้ามทุก batch
- ใน `src/app/api/ingest/route.ts`: ใช้ `client_created_at` (หาก valid และไม่ล้ำอนาคตเกิน 60 วิ) ไม่งั้น fallback เป็น `new Date(batchBaseMs - idx * 100).toISOString()`
- แก้ลำดับ `created_at` ย้อนหลังของข้อมูลรอบ 30 ธ.ค. (2,373 รายการ) ใน Supabase เรียบร้อยแล้วโดยไม่แตะคอลัมน์อื่น
- **ห้าม** กลับไปใช้ `new Date().toISOString()` ตรงๆ ใน `.map()` ของ `/api/ingest`

---

## 8. Next.js 14 แคช Supabase REST GET response ใน `fetch-cache` (`/api/retry-pending`)

**อาการที่พบ (เหตุการณ์ 2026-12-31):**
- เรียก `GET /api/retry-pending` แล้วคืน `"Successfully queued 29 pending item(s)"` ทั้งที่ใน Supabase มี `pending` จริง **565 รายการ** (ค่า `29` เป็นผลลัพธ์เก่าที่ค้างอยู่จากรอบก่อนหน้าใน `.next/cache/fetch-cache`)

**สาเหตุ:**
- Next.js 14 patch `global.fetch()` ให้ cache GET response เป็นค่าเริ่มต้น และ Supabase JS v2 ยิง query ผ่าน `fetch()` แบบ GET จึงถูกแคชไว้ แม้จะใส่ `export const dynamic = 'force-dynamic'` แล้วก็ตาม

**✅ วิธีที่ถูกต้อง (แก้แล้ว 2026-12-31):**
- ใน `src/lib/supabase.ts`: ส่ง custom `global.fetch` พร้อม `cache: 'no-store'` ให้ `supabaseAdmin` ทุกครั้ง (**ห้ามลบออก**)
- ใน `src/app/api/retry-pending/route.ts`: ใส่ทั้ง `export const dynamic = 'force-dynamic'`, `export const fetchCache = 'force-no-store'`, และ `export const revalidate = 0`

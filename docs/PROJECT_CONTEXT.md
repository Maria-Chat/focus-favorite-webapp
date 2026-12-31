# Project Context & Handoff (Focus Favorite Webapp)

> 📌 **คำแนะนำสำหรับ AI Agent ในอนาคต:** 
> ไฟล์นี้คือ Master Document ที่รวมและอัปเดตข้อมูลล่าสุดจาก PRD และ Implementation Plan เดิม (ซึ่งถูก Deprecate ไปแล้ว) ให้อ่านไฟล์นี้และ `docs/HANDOFF_RESOURCE_SAFETY.md` ก่อนเริ่มงานเสมอ

## 1. Project Overview (ภาพรวมโปรเจกต์)
**ชื่อโปรเจกต์:** Saved Content Manager (Second Brain for Social Media)
**เป้าหมาย:** ระบบรวบรวม จัดหมวดหมู่ และค้นหาคอนเทนต์ที่ผู้ใช้กด Saved ไว้บนโซเชียลมีเดียต่างๆ (YouTube, TikTok, Facebook) โดยอัตโนมัติ

**โครงสร้างระบบ (Decoupled Architecture):**
1. **Chrome Extension (Data Collector):** ทำหน้าที่ดึงข้อมูล (DOM Scraping) คอนเทนต์ที่หน้า Saved บน Desktop 
2. **Next.js Web Application:** ทำหน้าที่รับข้อมูลผ่าน API (`/api/ingest`), รัน AI Pipeline เบื้องหลังผ่าน Inngest, และเป็น Mobile-First Web App สำหรับค้นหาและแสดงผล (Feed / Map View)

---

## 2. Technical Stack ล่าสุด (ณ ปี 2026)
- **Frontend / Backend:** Next.js 14 (App Router)
- **Database:** Supabase (PostgreSQL + `pgvector`)
- **Deployment:** Hostinger VPS (Ubuntu) บริหารจัดการด้วย `pm2`
- **Background Jobs:** Inngest (รันผ่าน `inngest dev` ร่วมกับ `pm2` เพื่อข้ามข้อจำกัด Serverless Timeout)
- **AI / Machine Learning (Hybrid Architecture):**
  - **Categorization & Extraction (Default on Mac Local):** Antigravity CLI (`agy`) ผ่าน Subprocess แบบ Non-interactive (`src/lib/ai/agy-cli.ts`) โดยใช้ Google OAuth บนเครื่อง Mac (default model: `gemini-helium-low`) — สลับเป็น **Gemini API (`gemini-3.8-flash`)** เองได้จากหน้าตั้งค่า LLM (ไม่มี Auto-Fallback อัตโนมัติไปหา Gemini API)
  - **Embeddings:** Gemini API (`gemini-embedding-2` เวกเตอร์ 768-dim — คงไว้เพื่อใช้กับข้อมูลเดิม 10,000+ รายการใน Semantic Search)
  - **Speech-to-Text:** OpenAI API (`whisper-1`)
- **Tools:** 
  - `yt-dlp` (ติดตั้งตรงบน VPS, ใช้ผ่าน `child_process.spawn`)
  - Google Maps Geocoding / Places API

---

## 3. Data Pipeline & Workflow
1. **Ingestion:** Chrome Extension รันโหมด Incremental Sync → ส่ง batch array ไปที่ Web App `POST /api/ingest` (chunk ละ 500 items).
2. **Queueing:** บันทึกลง Supabase (status: `pending`) → ส่งเข้า Inngest Trigger `app/saved_item.ingested`.
3. **Background Processing (Inngest `process-saved-item`):**
   - **Audio:** โหลดเสียงด้วย `yt-dlp` ลง Temp Dir -> แปลงเป็นข้อความด้วย Whisper (`whisper-1`).
   - **Extraction:** เรียก `extractSavedItemMetadata()` (`src/lib/ai/extract.ts`) ตาม Provider ที่เลือกใน `.local/llm-settings.json` (`agy-cli` บน Mac Local หรือ `gemini-api`) สกัด Topics, Tags, Places (คืนค่าเป็น JSON/Zod Schema).
   - **Geocoding:** นำ Places ไปหาพิกัด Lat/Lng ด้วย Google Maps API.
   - **Vectorization & Save:** นำข้อมูลไปแปลงเป็น Embedding ด้วย `gemini-embedding-2` และอัปเดตลง Supabase (status: `completed`).

---

## 4. Resource Safety & Operational Guidelines (สำคัญมาก ⚠️)
โปรเจกต์นี้มีข้อจำกัดเรื่องพื้นที่ Disk และ API Costs ที่เคยเกิดปัญหามาก่อน โปรดปฏิบัติตามกฎเหล่านี้อย่างเคร่งครัด:

1. **AI Circuit Breaker (ป้องกันกินเครดิตฟรี & ถนอมโควตา `agy`):** 
   - หาก Gemini คืนค่า `402 (prepayment credits are depleted)` หรือ `agy` คืนค่า quota exhausted / auth error / unavailable ตัว Circuit Breaker บน `globalThis` (`src/lib/ai/extract.ts`) จะตัดวงจร (Pause) 10 นาทีทันที **และห้าม Fallback อัตโนมัติจาก `agy-cli` ไปหา Gemini API เด็ดขาด** ห้ามนำออก
   - Inngest ตั้ง `throttle: { limit: 12, period: "1m" }` เพื่อลดความเสี่ยงโควตา `agy` เต็มระหว่าง Batch Sync
2. **การจัดการ Queue ที่ซ้ำซ้อน (Pagination Bug):**
   - เคยมีบั๊กใน `/api/retry-pending` ที่ดึงข้อมูลซ้ำเข้ามาในคิว แก้ไขแล้วโดยเพิ่ม `.order('id')` คู่กับ `.range()`
   - ใน `src/lib/inngest/functions.ts` มี Guardrail: `if (item.status === 'completed') return;` เพื่อข้ามงานซ้ำทันที
3. **การจัดการ Disk Space:**
   - **ห้ามใช้ `killall -9` กับ yt-dlp** เพราะจะทำให้ไฟล์ชั่วคราว (`_MEI*`) บวมเต็มเครื่อง (เคยทำดิสก์เต็ม 41GB มาแล้ว)
   - มี Script ป้องกัน: `npm run cleanup` (ล้างไฟล์ขยะ) และ `npm run watchdog` (เฝ้าดิสก์เบื้องหลัง)
4. **Supabase Keep-Alive (ป้องกัน Auto-Pause):**
   - ตั้ง `crontab` บน VPS (`0 2,14 * * *` = 09:00 และ 21:00 น. เวลาไทย) รัน `/root/supabase-keepalive.sh` ยิง Query เบาๆ ไปที่ Supabase ทุก 12 ชม. เพื่อป้องกันการ Pause อัตโนมัติหลังไม่ใช้งานเกิน 7 วัน (ดูรายละเอียดใน `docs/KNOWN_ISSUES.md` หัวข้อที่ 5 และ `docs/HANDOFF_RESOURCE_SAFETY.md`)

---

## 5. การแสดงผล (User Interface)
- **Feed View:** Infinite Scroll, ตัวกรองแพลตฟอร์ม/References/ประเภทคอนเทนต์ (`ทั้งหมด / วิดีโอ / โพสต์`), ปุ่มสลับลำดับ (`ล่าสุดก่อน / เก่าสุดก่อน`), รองรับ Native Embed (Iframe ของ YT/FB) หรือเล่นตรงผ่าน `<video>` tag ถ้าดึงไฟล์ .mp4 ได้
- **Map View:** แสดงหมุดสถานที่จาก AI ด้วย `react-leaflet` (Leaflet) พร้อมระบบค้นหาแบบ Adaptive Split View, Auto-fitBounds ทุกจุดที่ค้นพบ, Progressive Rendering, GPS Current Location (ดู `docs/MAPVIEW_SEARCH_SPEC.md`) และระบบรวมคอนเทนต์หลายไอเทมต่อ 1 พิกัด (Multi-Items per Location, ดู `docs/MAPVIEW_MULTI_ITEMS_SPEC.md`)
- **Semantic Search:** ค้นหาเนื้อหาด้วย Context (Cosine Similarity) 
- **AI Queue & Health Monitor + LLM Settings:** ป้ายสถานะเรียลไทม์บน Header แสดงสถานะคิว Inngest / โควตา `agy` / Circuit Breaker พร้อมปุ่มสั่ง Retry Pending และปุ่มไอคอนฟันเฟืองเปิด `LlmSettingsModal` (สลับ `agy-cli` / `gemini-api`, ดึงรายชื่อโมเดลจาก `agy models`, แสดงโควตา 5h/weekly, ตั้งเกณฑ์แจ้งเตือนโควตา, ปุ่มทดสอบ LLM) และปลดระวาง DevSandbox ออกเพื่อความปลอดภัยของข้อมูล (ดู `docs/AI_QUEUE_MONITOR_AND_SANDBOX_REMOVAL_SPEC.md`) 

*(หมายเหตุ: ไฟล์ `prd.md` และ `IMPLEMENTATION_PLAN.md` เดิม เป็นข้อมูลเก่าและถูก Deprecated แล้ว ให้อ้างอิงการทำงานจากไฟล์นี้เป็นหลัก)*

---

## 6. AI Directives & Standing Orders (กฎเหล็กสำหรับ AI)
> 🚨 **กฎถาวร (Standing Order) ที่ตกลงกับ User ไว้ (ตั้งแต่ 2026-10-09):**
> "นับตั้งแต่นี้เป็นต้นไป ทุกครั้งที่เราทำฟีเจอร์ใหม่เสร็จ หรือแก้บั๊กสำคัญจบ ให้คุณประเมินด้วยตัวเองเสมอว่ามีโค้ด โครงสร้าง หรือข้อควรระวังอะไรเปลี่ยนไปไหม ถ้ามี ให้คุณอัปเดตไฟล์ในโฟลเดอร์ `docs/` เองทันทีเงียบๆ แล้วค่อยมารายงานฉันตอนท้ายพร้อมกับผลงาน"
> 
> *คำสั่งสำหรับ AI:* ห้ามรอให้ User สั่ง "จดบทเรียน" หากคุณเพิ่งแก้โค้ดที่ซับซ้อน หรือรื้อโครงสร้างใหม่ ให้คุณใช้ Tool แก้ไขไฟล์ `KNOWN_ISSUES.md`, `PROJECT_CONTEXT.md`, หรือ `UI_UX_GUIDELINES.md` อย่างเงียบๆ ด้วยตนเองให้เสร็จก่อน แล้วค่อยแจ้ง User ในสรุปงานว่าคุณได้บันทึกการเปลี่ยนแปลงนั้นให้แล้ว

---

## 7. Development & Debugging Workflow
- **Checking DB Status:** ในการตรวจสอบสถานะการประมวลผล (ว่าคิว Inngest บน VPS ทำงานถึงไหนแล้ว) **ห้าม** พยายาม SSH เข้า VPS เพราะเราไม่มีสิทธิ์เข้าถึง ให้รันสคริปต์ `node --env-file=.env.local check_status_now.mjs` ที่เครื่อง Local แทน สคริปต์นี้จะยิง API ไปเช็คที่ Supabase โดยตรงและสรุปยอด Completed, Pending, Error ให้ทันที
- **Extension Target:** ไฟล์ `background.js` ของ Chrome Extension ถูก Hardcode เป้าหมาย `API_ENDPOINT` ไปที่ VPS IP (`http://72.62.254.106:3000/api/ingest`) เพื่อให้ผู้ใช้ใช้งานจริง หากจะเทสบนเครื่อง Local ต้องแก้ IP กลับมาด้วยเสมอ

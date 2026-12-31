# Handoff: Resource Safety (Memory / Storage) — Focus Favorite Webapp

> เอกสารส่งต่องานสำหรับ chat/agent ถัดไป · อัปเดตล่าสุด: 2026-10-06 11:50 (+07)
> **อ่านไฟล์นี้ก่อนเริ่มงานทุกครั้ง** และอัปเดตส่วน "สถานะ" เมื่อทำเสร็จแต่ละเฟส

## 1. บริบท
- Stack: Next.js 14 (App Router) · Inngest (local `inngest-cli dev`) · Supabase (pgvector) · Gemini (`@ai-sdk/google`) · OpenAI Whisper · yt-dlp · Chrome extension (`chrome-extension/`)
- งานหลัก: sync รายการ Saved จาก Facebook (~10,000+ items) → `/api/ingest` → Supabase (`status='pending'`) → Inngest `process-saved-item` → AI วิเคราะห์ → `status='completed'`
- ผู้ใช้สื่อสารภาษา **ไทย**
- เครื่อง: MacOS ดิสก์ 113GB (พื้นที่ว่างน้อย ต้องระวังเสมอ)

## 2. ประวัติเหตุการณ์ disk เต็ม (3 ครั้ง)
| # | ต้นเหตุ | ขนาด | การแก้ |
|---|---|---|---|
| 1 | Chrome cache จาก auto-scroll Facebook (รูป/วิดีโอ) | ~3GB | ล้าง cache (ยังไม่มีการป้องกันถาวร → Phase 3) |
| 2 | `~/.npm/_logs` บวมจาก Inngest retry วนลูปตอน Gemini ตอบ 402 (เครดิตหมด) | ~5GB | ลบ log + `.npmrc logs-max=3` + fail-fast 402 |
| 3 | **`$TMPDIR/_MEI*`** — `bin/yt-dlp_macos` (PyInstaller onefile) แตกไฟล์ ~72MB ทุกครั้งที่รัน และโค้ดเดิมใช้ `killall -9` ทำให้ไม่ได้ลบ → 667 โฟลเดอร์ | **~41GB** | ลบแล้ว + เปลี่ยนไปใช้ yt-dlp จาก pip + per-job temp dir |

> [!WARNING]
> ห้ามกลับไปใช้ `bin/yt-dlp_macos` เป็นตัวหลัก และห้ามใช้ `killall -9` กับ yt-dlp

## 3. สถานะ (ณ 2026-10-06 11:50)
- Supabase: Total 7,182 · Completed 7,127 · **Pending 55** · Error 0
- ❗ **Gemini เครดิตหมดรอบล่าสุด (402)** → Circuit breaker ทำงานได้สมบูรณ์ ตัดวงจรหยุด Inngest ทันทีโดยไม่มี Infinite Retry (ค่าใช้จ่าย 150 บาทที่หายไป เกิดจากการรันสำเร็จ 1,000 ชิ้น ซึ่งใช้ `gemini-3.8-flash` ตกอยู่ประมาณ 0.15 บาท/item ซึ่งเป็นราคาปกติ ไม่ใช่บั๊ก)
- ❗ **บั๊ก API นำคิวเข้า Inngest ซ้ำ** → พบว่า `GET /api/retry-pending` ดึงข้อมูลเก่าที่ completed แล้วเข้าไปในคิวถึง 1,500 รายการ เนื่องจากขาด `.order('id')` คู่กับ `.range()` (PostgreSQL Pagination)
  - **แก้ไขแล้ว:** เติม `.order('id')` ใน `/api/retry-pending/route.ts` เรียบร้อย
  - **แก้ไขแล้ว:** ป้องกันด้วยการเติม `if (item.status === 'completed') { return skip; }` ใน `process-saved-item` (Inngest) ทำให้ระบบเตะคิวที่ซ้ำซ้อน 1,500 อันทิ้งได้ในเสี้ยววินาทีโดยไม่เสียเครดิต AI สตางค์เดียว
- Next.js dev + Inngest dev คาดว่ายังรันอยู่เบื้องหลัง (กำลังค่อยๆ เตะคิวซ้ำทิ้ง + รัน 55 ตัวที่เหลือ)
- Disk watchdog **รันอยู่เบื้องหลัง** (`nohup`, log ที่ `.logs/watchdog.log`) · พื้นที่ว่าง ~43GB · ไม่มี `_MEI*`/`fav_*` ค้าง
- เช็คสถานะ DB: `node check_status.js` · เช็ค Inngest runs: GraphQL `localhost:8288/v0/gql`

### Checklist ก่อนรันข้อมูลที่เหลือ
1. เติมเครดิต Gemini (AI Studio) → ยืนยันด้วย `node scratch_test_gemini.mjs` (ต้องการ API KEY ที่ยังไม่ติด limit)
2. (ถ้า Inngest คิวบวมมาก) แนะนำ restart `inngest dev` เพื่อเคลียร์คิวและแรม (เพราะ Inngest ใช้ in-memory sqlite)
3. `curl localhost:3000/api/retry-pending` → นำเฉพาะ `pending` items กลับเข้า Inngest
4. Reload extension v1.1.0 ใน `chrome://extensions` → เปิด Facebook Saved → ใช้โหมด **"Sync All From Scratch"** (โหมด Sync New จะหยุดทันทีเพราะรายการบนสุดถูก sync ไปแล้ว; server ข้ามรายการที่มีอยู่แล้วเอง)
5. เฝ้าดูด้วย `node check_status.js` + Chrome Task Manager (RAM ของ tab ควรคงที่)

## 4. แผนและความคืบหน้า
แผนเต็ม: `~/.gemini/antigravity-ide/brain/599c3f5f-b1b3-4ca8-b103-370c917ac16f/resource_safety_plan.md`

### ✅ Phase 0 — Guardrail ระดับเครื่อง (เสร็จ)
- `.npmrc` → `logs-max=3`, `loglevel=warn`
- `scripts/cleanup.sh` (`npm run cleanup`) → ลบ `_MEI*` เก่ากว่า 3 นาที, `fav_*`/`audio_*` เก่ากว่า 10 นาที, `~/.npm/_logs`, `.logs` เก่ากว่า 1 วัน, `~/.cache/yt-dlp`
- `scripts/disk-watchdog.sh` (`npm run watchdog`) → ทุก 60 วิ: ว่าง < 3GB รัน cleanup, < 1.5GB `pkill` Inngest + macOS notification (ปรับด้วย env `WARN_GB`, `STOP_GB`, `INTERVAL`)
- `.logs/` อยู่ใน `.gitignore`
- ⏳ ยังไม่ทำ: `scripts/dev-safe.sh` (preflight เช็ค ≥5GB + รัน next/inngest/watchdog พร้อมกัน + log rotation)

### ✅ Phase 1 — Inngest pipeline `src/lib/inngest/functions.ts` (เสร็จ + verified)
- `YTDLP_BIN` เลือกตามลำดับ: `$YTDLP_PATH` → `~/.pyenv/versions/3.9.17/bin/yt-dlp` (2025.10.14) → brew → `bin/yt-dlp_macos` (fallback สุดท้าย)
- `downloadAudio()` ใช้ `spawn` + timeout 20s (SIGTERM แล้วค่อย SIGKILL), ตั้ง `TMPDIR=jobDir` ให้ child, `--max-filesize 25M`, `--audio-quality 9`, `--no-cache-dir`
- per-job dir `$TMPDIR/fav_<id>_xxxx` ลบใน `finally` เสมอ
- `handleAiError()` → 402/billing = `NonRetriableError` + circuit breaker พัก AI 10 นาที (`aiPausedUntil`, in-memory); 429 = `RetryAfterError("2m")`
- `processSavedItem` เพิ่มการดัก `if (status === 'completed') { return skip }` เป็น Guardrail สุดท้ายกัน Inngest รันตัวที่เสร็จแล้วซ้ำแบบฟรีๆ (ป้องกัน API Retry queue duplication bug)
- `generateObject`/`embed` ตั้ง `maxRetries: 0` (ให้ Inngest คุม retry เท่านั้น)
- `throttle: 30/นาที`, `retries: 2`, `concurrency: 1`
- `fetch-item` select เฉพาะคอลัมน์ที่ใช้; รวม embed + update DB เป็น step `embed-and-save` (vector ไม่ถูกเก็บใน step state)
- ตัด transcript ≤ 8,000 ตัวอักษร; log error 1 บรรทัดผ่าน `logError()`
- Verified: ไม่มี `_MEI*` ใหม่เกิดขึ้น, process ที่รันคือ python3.9 yt-dlp

### ✅ Phase 2 — Ingest API `src/app/api/ingest/route.ts` (เสร็จ + verified 2026-10-05 11:28)
ผู้ใช้อนุมัติ: **เก็บ `synced_history.json` เดิมไว้เป็น backup แต่เลิกเขียนเพิ่ม** (ไฟล์ยังอยู่ 9.5MB, ไม่ถูกแตะแล้ว)
- [x] POST: เลิก read/write `synced_history.json` (เดิมโหลด+เขียนใหม่ 9.5MB ทุก request, `findIndex` O(n²))
- [x] POST: แบ่ง chunk 500 (`DB_CHUNK`) สำหรับ `.in('url', …)` + insert, ส่ง event ทีละ 100
- [x] POST: response เหลือแค่ `{message, count, inserted, skipped}` (ตัวเลข) — popup.js ไม่ได้อ่าน field เหล่านี้
- [x] GET: อ่านจาก Supabase 100 รายการล่าสุด + `count: 'exact'` → response 79KB (เดิม 9.5MB)
- [x] DELETE: ลบเฉพาะ Supabase (เหมือนเดิม) ไม่แตะไฟล์ backup; ข้อความยืนยันใน DevSandbox แก้ให้ชัดว่าลบทั้ง DB
- [x] `DevSandbox.tsx` แสดง "ล่าสุด 100 จาก N"
- `scratch_analyze.js` ยังอ่านไฟล์ backup ได้ตามเดิม

### ✅ Phase 3 — Chrome extension `chrome-extension/` (v1.1.0, ตรวจและแก้บั๊ก 2026-10-06 00:00)
ผลตรวจรอบแรก (11:35) เจอบั๊กสำคัญ แก้แล้วดังนี้:
- [x] **DOM cleanup ไม่เคยทำงาน** — ไม่มีโค้ดตั้ง `data-fav-extracted` → ตอนนี้ mark การ์ดตอน extract (เฉพาะเมื่อเจอขอบการ์ดจริง `foundBoundary`)
- [x] **ข้อมูลหายเงียบๆ** — batch ที่ส่งไม่สำเร็จถูกทิ้ง (คอมเมนต์ "will retry" แต่ไม่มี retry) + popup ข้ามการส่งที่เหลือถ้ามีส่งสำเร็จบางส่วน → ตอนนี้เก็บใน `pending` จน server ยืนยัน, retry ทุก flush, ส่ง `failedItems` กลับให้ popup ส่งซ้ำ
- [x] **mark synced ก่อนส่งจริง** (popup.js) → ตอนนี้ mark หลัง server ตอบ OK ทีละ chunk
- [x] **ลบ node (`video/iframe/svg`) ออกจาก DOM ของ React** เสี่ยงทำหน้า FB พัง → ตอนนี้แบบ non-destructive: ถอด `src/srcset`, `video.pause()+load()` เฉพาะการ์ดที่เลื่อนพ้นจอแล้ว
- [x] **fetch localhost จาก content script** (origin = facebook.com → โดน CORS/Local Network Access prompt) → ย้ายไป `background.js` (service worker, retry 3 ครั้ง, mark synced หลังยืนยัน) + `host_permissions: http://localhost:3000/*`
- [x] **ยังสแกนทั้งหน้าทุกรอบ (O(n²))** → `extractSavedContent(incremental=true)` ข้าม link ที่ `data-fav-seen === href` (กัน FB recycle node)
- [x] Memory guard: JS heap > 1.5GB → cleanup + พัก 5 วิ; เก็บเฉพาะ URL (ไม่เก็บ item เต็ม) ใน memory; response กลับ popup เหลือแค่ตัวเลข + failedItems
- ตรวจแล้ว: `node --check` ผ่านทุกไฟล์, manifest เป็น JSON ถูกต้อง, `/api/ingest` OPTIONS/POST ตอบปกติ
- ⚠️ ยังไม่ได้ทดสอบบนหน้า Facebook จริง (agent ทำแทนไม่ได้) — ดู console ของ tab (`⚡ Batch upload failed`) และ service worker ใน `chrome://extensions`

### ⏳ Phase 4 — กฎสำหรับ AI agent
- ก่อนเริ่มงานยาว: `df -h /` ถ้า < 5GB ต้องแจ้งผู้ใช้ก่อน
- output ของคำสั่งต้องจำกัดด้วย `| tail`/`head` เสมอ ห้ามเขียน log ไม่จำกัด
- monitor ด้วย `node check_status.js` (เบา) แทนการเปิด browser/screenshot ถี่ๆ
- เจอ error เดิมซ้ำ (เช่น 402) → หยุด worker ทันที
- ถ้าพื้นที่หายเร็วผิดปกติ: เช็ค `du -sh $TMPDIR ~/.npm/_logs ~/Library/Caches` ก่อนอย่างอื่น

## 5. คำสั่งที่ใช้บ่อย
```bash
node check_status.js                    # สถานะคิวใน Supabase
npm run cleanup                         # คืนพื้นที่
npm run watchdog                        # เฝ้าดิสก์ (รันใน terminal แยก)
curl localhost:3000/api/retry-pending   # re-queue pending ทั้งหมดเข้า Inngest (แก้บัก .order() กันข้อมูลซ้ำแล้ว)
df -h / ; du -sh $TMPDIR ~/.npm/_logs   # เช็คพื้นที่
```

## 6. VPS operations (อัปเดต 2026-10-13)
- **VPS:** `root@72.62.254.106` เข้าด้วย SSH key ได้แล้ว (`~/.ssh/id_ed25519` บน Mac ของ Maria) โค้ดอยู่ที่ `/root/focus-favorite-webapp`
- **pm2:** `focus-web` (Next.js :3000) + `focus-worker` (Inngest dev server :8288) → `pm2 list`, `pm2 logs focus-web --err --lines 100 --nostream`
- 💡 **กรณีเจอ 502 Bad Gateway:** เกิดจาก Nginx/OpenResty รันปกติ แต่ Next.js (`focus-web` พอร์ต 3000) ดับอยู่ ให้ SSH เข้าไปเช็ค `pm2 list` หากพบว่าว่างเปล่า ให้กู้คืนด้วย `pm2 resurrect`
- 🛡️ **Auto-start on boot:** ตั้งค่า `pm2 startup systemd` และ `systemctl enable pm2-root` พร้อม `pm2 save` เรียบร้อยแล้ว (อัปเดต 2026-10-21) ป้องกัน PM2 หายเมื่อเซิร์ฟเวอร์รีบูต
- ⏰ **Supabase Keep-Alive Cron (อัปเดต 2026-11-23):** ตั้ง crontab บน VPS (`0 2,14 * * *` = 09:00 และ 21:00 น. เวลาไทย) เรียก `/root/supabase-keepalive.sh` ยิง `GET /rest/v1/saved_items?select=id&limit=1` ไปที่ Supabase ทุก 12 ชม. เพื่อป้องกัน Supabase Free Tier ถูก Auto-Pause หลังไม่มีการใช้งาน 7 วัน (เก็บ log แบบจำกัด 100 บรรทัดล่าสุดที่ `/var/log/supabase-keepalive.log`)
- ⚠️ log ของ Inngest/Next บน Mac เป็นของเครื่อง Local **ไม่ใช่ VPS** ต้องดูผ่าน SSH เท่านั้น
- ⚠️ บรรทัด `llm 402` ใน log ของ focus-web ไม่มี timestamp ห้ามสรุปเวลาที่เกิดจากบรรทัดนี้ ให้ทดสอบ key จริงด้วย curl ก่อนสรุปว่าเครดิตหมด

### เหตุการณ์ 2026-10-10: 1,093 ชิ้นค้างเป็น pending
- Gemini ตอบ 402 ("prepayment credits are depleted") → `NonRetriableError` → run ถูกตัดจบ แต่ item ยังเป็น `pending` (ไม่ใช่ `error`) และไม่มีใครรันต่อ
- ทดสอบ 2026-10-13 key เดียวกัน + `gemini-3.8-flash` ตอบปกติ และเครดิตแทบไม่ลด ยังไม่ทราบสาเหตุของ 402 แน่ชัด
- **บั๊ก:** `GET /api/retry-pending` ถูก Next.js prerender ตอน build → ตอบ "No pending items found." ทุกครั้ง แก้ด้วย `export const dynamic = 'force-dynamic'` (ต้อง rebuild บน VPS ถึงมีผล)
- **วิธีที่ใช้แทน:** `scripts/requeue_pending.mjs` ส่ง event ตรงเข้า Inngest:
  ```bash
  scp scripts/requeue_pending.mjs root@72.62.254.106:/root/focus-favorite-webapp/
  ssh root@72.62.254.106 'cd /root/focus-favorite-webapp && node --env-file=.env.local requeue_pending.mjs'
  ```
- ความเร็วจริงประมาณ 6 ชิ้น/นาที (concurrency 1)
- **อีกเรื่อง:** yt-dlp บน VPS โดน YouTube บล็อก ("Sign in to confirm you're not a bot") → ข้ามการดึงเสียง ต้องใส่ cookies ถ้าต้องการ transcript จากเสียง

### เหตุการณ์ 2026-11-23: Supabase Free Tier Auto-Pause & Keep-Alive Cron
- **อาการ:** เว็บแสดง `0 Saved`, `POST /api/ingest` ไม่เข้าคิว Gemini (`0 new`), และ VPS log ขึ้น `ENOTFOUND yiqwtpcfibtnchvwfdgg.supabase.co` เนื่องจากไม่ได้ใช้งานเกิน 7 วันจน Supabase Free Tier Auto-Pause
- **การกู้คืน:** กด **Restore project** ที่ Supabase Dashboard (ระหว่างบูตมีช่วง `HTTP 521` และ `404 PGRST205` ชั่วคราว ~1–2 นาที ก่อนข้อมูลครบ 10,466 รายการกลับมาปกติ)
- **การป้องกันถาวร:** สร้าง `/root/supabase-keepalive.sh` (`chmod 700`) ไว้นอก git repo เพื่อไม่ชน `git pull` และตั้ง `crontab` รันวันละ 2 ครั้ง (`0 2,14 * * *` = 09:00 / 21:00 น. เวลาไทย) พร้อมจำกัด log ที่ `/var/log/supabase-keepalive.log` ไม่เกิน 100 บรรทัด (รายละเอียดข้อควรระวังดูเพิ่มเติมใน `docs/KNOWN_ISSUES.md` หัวข้อที่ 5)

## 7. อัปเดต 2026-10-14 — HTTPS, deploy, Map View
### สถานะคิว
- ประมวลผลครบแล้ว: completed 10,343 / pending 0 / error 0

### HTTPS (จำเป็นสำหรับ geolocation บนมือถือ)
- URL หลัก: **https://72-62-254-106.sslip.io** (ส่วน `http://72.62.254.106:3000` ยังใช้ได้ และ Chrome extension ยังส่งไปที่ URL เดิม)
- ใช้ Nginx Proxy Manager container `npm` ที่มีอยู่แล้ว แต่**ไม่ได้ตั้งผ่าน UI** → config เขียนมือที่ `/root/npm/data/nginx/custom/http.conf` (ใน container คือ `/data/nginx/custom/http.conf`)
  - port 80: ACME challenge + redirect ไป https
  - port 443: proxy ไป `http://172.18.0.1:3000` (gateway ของ docker network `proxy`)
- Cert: Let's Encrypt ชื่อ `focus-sslip` อยู่ใน `/root/npm/letsencrypt/live/focus-sslip/`
- ต่ออายุ: cron บน host `17 3 * * * docker exec npm certbot renew --cert-name focus-sslip ...` ⚠️ **ยังไม่ได้ยืนยัน** เพราะตอนทดสอบ `--dry-run` ค้างจนต้องยกเลิก ต้องตรวจสอบก่อนหมดอายุ (~2027-01-12)
- หลังแก้ config ต้องรัน: `docker exec npm nginx -t && docker exec npm nginx -s reload`

### Deploy (โค้ดบน VPS ตรงกับ GitHub `master` แล้ว)
```bash
git push
ssh root@72.62.254.106 'cd /root/focus-favorite-webapp && git pull && npm run build && pm2 restart focus-web'
```
- ระหว่าง build + restart เว็บจะดับประมาณ 1–2 นาที ถ้ามีงานค้างในคิวให้รอจนเสร็จก่อน
- ไม่ต้องรีสตาร์ท `focus-worker` (Inngest dev server) ยกเว้นแก้ config ของ Inngest
- บน VPS มีไฟล์ scratch ที่ถูกลบไว้ (`git status` ขึ้น D) ไม่กระทบการ pull

### Map View fixes (`src/components/MapView.tsx`) — deploy แล้ว
- `09e57e8` current location: ลอง GPS แม่นยำ (8 วิ) ก่อน ถ้าไม่ได้ค่อย fallback ไปตำแหน่งจาก network (15 วิ) + ข้อความ error บอกสาเหตุจริง (ต้อง HTTPS / ไม่ได้ให้สิทธิ์ / หมดเวลา)
- `dbe733f` `MapRecenter` เคยใช้ array เป็น dependency ของ effect → flyTo กลับไปที่หมุดที่เลือกทุกครั้งที่ re-render แก้แล้วโดยใช้ `lat`/`lng` เป็นตัวเลขแทน
- `9665da1` search: ถ้าหมุดที่เลือกไม่อยู่ในผลค้นหา ให้เลือกผลแรกแทน, Enter ไปที่ผลแรก + ปิดคีย์บอร์ด, แสดงป้าย "N จุด"/"ไม่พบ"
- `fc6fe0f` search results UX (ตาม `docs/MAPVIEW_SEARCH_SPEC.md`): fitBounds ทุกจุดที่ค้นพบ, ปุ่ม "ดูทั้งหมด N จุด", สลับเป็นการ์ดขวาแบบเลื่อน (Desktop) / ปัดแนวนอน (Mobile), Two-way sync หมุดกับการ์ด, Progressive rendering โหลดทีละ 40+30 จุด
- `f411550` auto-locate on open & zero-jump: เปิดแท็บ Map View แล้วเรียกหาพิกัด GPS ทันที ไม่ force เลือก `allLocations[0]`, จำพิกัดล่าสุดใน `sessionStorage`, แสดง Marker แบบจุดฟ้าขอบขาวคู่รัศมี, และรีเซ็ต `targetMapLocation` เมื่อคลิกแท็บ Map จาก Navbar
- `42da7f9` multi-items per location: รวมสถานที่ที่มีหลายคลิปเข้าเป็นกลุ่มเดียวกัน, แสดง Badge Counter สีส้ม/ชมพูบนตัวหมุดแผนที่ (Leaflet `divIcon`), และแสดงแผงรายละเอียดแบบ Master-Detail (Header สถานที่ 1 ครั้ง + รายการคลิปทั้งหมดพร้อม Platform Badges) (รายละเอียดดูใน `docs/MAPVIEW_MULTI_ITEMS_SPEC.md`)

## 8. อัปเดต 2026-12-30 — Hybrid LLM Provider (`agy` CLI บน Mac Local)
- เพิ่มชั้นกลาง AI ใน `src/lib/ai/`:
  - `agy-cli.ts`: Subprocess wrapper สำหรับ `/usr/local/bin/agy` (`shell: false`, timeout graceful `SIGTERM` → `SIGKILL`, จำกัด buffer 2MB, รัน `cwd` ใน `$TMPDIR/focus-agy-sandbox` ที่ว่างเปล่า, ห้ามใส่ `--dangerously-skip-permissions`, ใส่ `--disable-slash-commands`)
  - `settings.ts`: เก็บค่า LLM provider/model/เกณฑ์แจ้งเตือนโควตา/auto-clean ใน `.local/llm-settings.json` (เขียนแบบ atomic, อยู่ใน `.gitignore` และ default เป็น `agy-cli` เฉพาะเครื่องที่พบ `agy` binary เพื่อไม่ให้กระทบ VPS)
  - `extract.ts`: รวม schema 12 topics, Zod validation, `globalThis` Circuit Breaker (Pause 10 นาที), และนโยบาย **ห้าม Fallback อัตโนมัติจาก `agy-cli` ไปหา Gemini API**
- **การป้องกันดิสก์ Mac เต็มจาก `agy`:**
  - เปิด `autoCleanConversation: true` เป็นค่าเริ่มต้น เพื่อสั่ง `agy conversations clean --yes <conversation_id>` ทันทีหลังจบงาน batch แต่ละชิ้น (ไม่กระทบ conversation ปกติของผู้ใช้)
  - อัปเดต `scripts/cleanup.sh` ให้ล้างไฟล์ค้างใน `$TMPDIR/focus-agy-sandbox` ที่เก่ากว่า 60 นาที (ไม่แตะ `~/.gemini/antigravity-cli`)
- **การถนอมโควตา `agy`:**
  - ปรับ Inngest `process-saved-item` throttle จาก `30/1m` เป็น `12/1m`
  - `/api/queue-status` อ่านโควตาจาก cache เท่านั้น ไม่ยิง `agy usage` ทุก 8 วินาที
  - Vector Embedding (`gemini-embedding-2`, 768-dim) ยังคงใช้ Gemini API ตามเดิมทั้งใน `functions.ts` และ `search/route.ts`
- **API ใหม่:** `GET/POST /api/llm-settings`, `GET /api/llm-models`, `POST /api/llm-test`
- **UI ใหม่:** `src/components/LlmSettingsModal.tsx` เชื่อมจากปุ่มฟันเฟืองใน `src/components/Navigation.tsx`
- ⚠️ หมายเหตุเรื่อง VPS: ตามการตัดสินใจของผู้ใช้ `agy` CLI ใช้เฉพาะบน **Mac Local** เท่านั้น บน VPS ที่ไม่มี `agy` binary ระบบจะ default เป็น `gemini-api` อัตโนมัติ

<div align="center">
  <img src="public/icon.svg" alt="Dipion Reader" width="88" height="88" />
  <h1>Dipion Reader</h1>
  <p><strong>استودیوی شیشه‌ای و دقیق برای PDF، کاغذ دیجیتال و Markdown</strong></p>
  <p>
    <a href="#قابلیت‌ها">قابلیت‌ها</a> ·
    <a href="#نصب">نصب</a> ·
    <a href="#شروع-سریع">شروع سریع</a> ·
    <a href="#میانبرها">میانبرها</a> ·
    <a href="#فناوری‌ها">فناوری‌ها</a> ·
    <a href="README.md"><strong>English</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-1.0.0-0a84ff?style=flat-square" alt="نسخه 1.0.0" />
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20PWA-14161b?style=flat-square" alt="پلتفرم‌ها" />
    <img src="https://img.shields.io/badge/tauri-v2-24C8D8?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/react-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/rust-1.88%2B-dea584?style=flat-square" alt="Rust 1.88+" />
    <img src="https://img.shields.io/badge/license-MIT-30d158?style=flat-square" alt="لایسنس MIT" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshot.jpg" alt="نمای محیط Dipion Reader" width="100%" />
</p>
<p align="center" dir="rtl">
  <sub>تب‌های چندسندی، نوار ابزارهای محبوب، کاغذ برداری زنده، پنل تنظیمات قلم و نوار ابزار شیشه‌ای شناور.</sub>
</p>

---

<div dir="rtl">

استودیوی حاشیه‌نویسی بردارمحور ساخته‌شده با **React 19**، **PDF.js**، **pdf-lib** و **Tauri v2 + Rust** برای ویندوز، مک، لینوکس، مرورگر و به‌صورت PWA قابل نصب. جزئیات زبان طراحی در [`.impeccable.md`](./.impeccable.md) آمده است.

## قابلیت‌ها

- **۱۹ ابزار حاشیه‌نویسی** — دست (`H`)، انتخاب (`V`)، کمند (`Q`)، قلم برداری حساس به فشار (`P`)، هایلایتر (`M`)، متن (`T`)، خط (`L`)، فلش (`A`)، مستطیل (`R`)، بیضی (`O`)، چندضلعی (`G`)، اندازه‌گذاری (`D`)، مُهر (`S`)، پاک‌کن (`E`)، اندازه‌گیری کالیبره‌شده (`U`)، فرمول KaTeX (`F`)، برش (`C`)، اسنپ‌شات (`Shift+S`) و تصویر (`I`).
- **دارایی‌ها و پیش‌تنظیم‌ها** — ۶۱۷ پیش‌تنظیم (۲۱ گروه)، ۹۸ مُهر استودیویی اورجینال (۷ دسته + ساخت مُهر سفارشی از اسنپ‌شات) و نوار ۱۰تایی ابزارهای محبوب با قابلیت شخصی‌سازی.
- **۲۲ الگوی کاغذ برداری** — سفید، خط‌دار، نقطه‌چین، شطرنجی، میلی‌متری، مهندسی، ایزومتریک، شش‌ضلعی، کرنل، صورت‌جلسه، چک‌لیست، برنامه‌ریز هفتگی، خطوط حامل موسیقی و استوری‌بورد در اندازه‌های A4، Letter و A5 با ۴ رنگ جوهر.
- **موتور سریع PDF** — تب‌های چندسندی، ۴ حالت نمایش صفحه (`Ctrl+1..4`) و صفحه‌ی جلد (`Ctrl+7`)، مرتب‌سازی/کپی/چرخش/حذف/برش صفحه، ادغام PDFها، نشانک‌ها و جست‌وجو در کل سند (`Ctrl+F`).
- **عملکرد دسکتاپ** — ذخیره‌سازی افزایشی ISO 32000-1 در Rust (`lopdf`)، پخش جریانی محدوده‌ای PDF (`pmpdf:`)، پنجره‌ی تک‌نمونه (Single-Instance) و به‌روزرسانی خودکار امضاشده از GitHub Releases.
- **استودیوی Markdown (بومی برای فارسی و RTL)** — نمایشگر، ویرایشگر و نمای دوتایی همگام با جداول GFM، چک‌لیست‌های تعاملی، فرمول‌های KaTeX، بلوک‌های کد با کپی، تشخیص خودکار RTL، یکسان‌سازی `ي`/`ك` به `ی`/`ک`، زوم ۵۰٪ تا ۲۵۰٪ و خروجی PDF در اندازه‌ی A4.
- **خروجی و ذخیره‌سازی** — خروجی PDF برداری قابل ویرایش (با sidecar داخلی)، خروجی مسطح (Flattened)، ذخیره‌ی خودکار در IndexedDB و پشتیبان‌گیری کامل با فرمت `.pmbackup.json`.
- **ارائه، چاپ و پوسته‌ها** — حالت ارائه تمام‌صفحه (`Ctrl+Shift+P`)، چاپ تمیز (`@media print`)، پالت فرمان (`Ctrl+K`) و سه پوسته‌ی روشن، تیره و سپیا.

## نصب

- **نسخه‌های آماده دسکتاپ** — دریافت نصب‌کننده‌های ویندوز (MSI/NSIS)، مک (یونیورسال) و لینوکس (AppImage / `.deb` / `.rpm`) از [GitHub Releases](https://github.com/alrzfrscn/Dipion-Reader/releases).
- **اجرای سریع ویندوز (بدون نیاز به Rust)** — با اجرای `DipionReader-Desktop.cmd`، برنامه در یک پنجره‌ی بدون کادر Chromium (`--app`) باز می‌شود.
- **افزودن به منوی Open with در ویندوز** (مختص کاربر فعلی، بدون نیاز به دسترسی ادمین):

</div>

<div dir="ltr">

```powershell
powershell -ExecutionPolicy Bypass -File scripts\register-pdf-openwith.ps1
```

</div>

<div dir="rtl">

- **وب / PWA** — قابل نصب مستقیم از مرورگرهای مبتنی بر Chromium (`display: standalone`).

## شروع سریع

پیش‌نیازها: **‎Node.js 20+‎** (در CI نسخه 22) و **‎Rust 1.88+‎** برای بیلد دسکتاپ.

</div>

<div dir="ltr">

```bash
# Web development & tests
npm install
npm run dev        # http://localhost:5173
npm test           # 41 test files, 447 passing tests
npm run build      # Type-check + production bundle in dist/

# Native desktop (Tauri v2)
# Linux deps: sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
npx @tauri-apps/cli dev
npx @tauri-apps/cli build
```

</div>

<div dir="rtl">

## میانبرها

میانبرها بر اساس کد فیزیکی کلید (`event.code`) تشخیص داده می‌شوند؛ بنابراین روی چیدمان **فارسی** و سایر زبان‌های غیرلاتین هم دقیقاً کار می‌کنند و در **Settings → Shortcuts** قابل تغییر هستند.

| بخش | کلیدها |
|---|---|
| **فایل و نما** | `Ctrl+O` بازکردن · `Ctrl+S` ذخیره · `Ctrl+P` چاپ · `Ctrl+F` جست‌وجو · `Ctrl+K` پالت · `Ctrl+,` تنظیمات · `Ctrl+Shift+P` ارائه · `0` فیت · `Ctrl+0` صددرصد |
| **چیدمان** | `Ctrl+1` تک‌صفحه · `Ctrl+2` پیوسته · `Ctrl+3` دوصفحه پیوسته · `Ctrl+4` دوصفحه · `Ctrl+7` صفحه‌ی جلد |
| **ویرایش** | `Ctrl+Z` / `Y` واگرد/ازنو · `Ctrl+X/C/V/D` برش/کپی/چسباندن/تکرار · `Ctrl+A` انتخاب همه · `Ctrl+G` / `Shift+G` گروه/لغو گروه |
| **ابزارها** | `H` دست · `V` انتخاب · `Q` کمند · `P` قلم · `M` هایلایتر · `T` متن · `L` خط · `A` فلش · `R` مستطیل · `O` بیضی · `G` چندضلعی · `D` اندازه‌گذاری · `S` مُهر · `E` پاک‌کن · `U` اندازه‌گیری · `F` فرمول · `C` برش · `Shift+S` اسنپ‌شات · `I` تصویر |
| **متن و ترکیبی** | `Ctrl+B/I/U` استایل · `Ctrl+M` فیت کادر · `Ctrl+Enter` ثبت · `Shift` زاویه ۱۵ درجه/مربع/دایره · `Space` جابه‌جایی موقت · `Esc` لغو |

### پرچم‌های راه‌اندازی

هم در URL و هم در خط فرمان دسکتاپ (با قالب‌های ‎`--flag`‎ و ‎`/flag`‎ و ‎`flag=value`‎) پشتیبانی می‌شوند:

</div>

<div dir="ltr">

```text
?new=A4+Landscape&fullscreen=1&print=1
--new "A4 Squared 5 mm" --fullscreen --print
```

</div>

<div dir="rtl">

## فناوری‌ها

| لایه | ابزارها |
|---|---|
| **فرانت‌اند** | React 19، TypeScript 7، Tailwind CSS 4، Zustand 5، Lucide، Vite 8 |
| **PDF و جوهر** | PDF.js 6 (`pdfjs-dist`)، pdf-lib 1.17 (Web Worker)، موتور جوهر quadratic-ribbon |
| **Markdown و ریاضی** | `marked` 18، `DOMPurify` 3.5، `katex` 0.19 |
| **دسکتاپ** | Tauri v2، ‎Rust 1.88+‎، `lopdf` 0.47، `rfd` 0.17 (GTK3 در لینوکس)، single-instance و updater امضاشده |
| **تست‌ها** | Vitest 5 (`41 فایل، 447 تست`) · Rust (`37 تست` در `src-tauri/src/`) |

## نکات

- خروجی فرمول‌ها و تبدیل Markdown به PDF برای حفظ دقیق چیدمان KaTeX و حروف‌چینی فارسی به‌صورت رستر تولید می‌شوند؛ حاشیه‌نویسی‌های متنی برداری باقی می‌مانند.
- بیلدهای دسکتاپ روی WebView2 (ویندوز)، WKWebView (مک) و WebKitGTK (لینوکس) اجرا می‌شوند؛ مرورگرهای Safari و Firefox آزمایش نشده‌اند.
- بازسازی آیکون‌ها: `python scripts/make_icons.py` · بازسازی مُهرها: `node scripts/generate-stamps.mjs`.
- مستندات: [`.impeccable.md`](./.impeccable.md) · [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`SECURITY.md`](./SECURITY.md) · [`CHANGELOG.md`](./CHANGELOG.md) · [`README.md`](./README.md).

## لایسنس

این پروژه تحت [لایسنس MIT](./LICENSE) منتشر شده است.

</div>

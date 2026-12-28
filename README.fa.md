<div align="center">
  <img src="public/icon.svg" alt="Dipion Reader" width="96" height="96" />
  <h1>Dipion Reader</h1>
  <p><strong>استودیوی شیشه‌ای و دقیق برای کار با PDF، کاغذ دیجیتال و Markdown</strong></p>
  <p>
    جوهر برداری، اشکال هندسی، متن غنی، فرمول‌های LaTeX، اندازه‌گیری کالیبره‌شده، ۹۸ مُهر آماده،<br />
    ویرایشگر و نمایشگر Markdown با پشتیبانی کامل از فارسی و راست‌به‌چپ (RTL)، ادغام PDF و حالت ارائه —<br />
    روی ویندوز، مک، لینوکس، مرورگر و به‌صورت PWA قابل نصب.
  </p>
  <p>
    <a href="#قابلیت‌ها">قابلیت‌ها</a> ·
    <a href="#نصب-و-نسخه‌های-دسکتاپ">نصب</a> ·
    <a href="#شروع-سریع">شروع سریع</a> ·
    <a href="#میانبرهای-صفحه‌کلید">میانبرها</a> ·
    <a href="#معماری-پروژه">معماری</a> ·
    <a href="README.md"><strong>English</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-1.0.0-0a84ff?style=flat-square" alt="نسخه 1.0.0" />
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20PWA-14161b?style=flat-square" alt="پلتفرم‌ها" />
    <img src="https://img.shields.io/badge/tauri-v2-24C8D8?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/react-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/typescript-7-3178C6?style=flat-square" alt="TypeScript 7" />
    <img src="https://img.shields.io/badge/rust-1.88%2B-dea584?style=flat-square" alt="Rust 1.88+" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshot.jpg" alt="نمای محیط Dipion Reader شامل نوار تب‌های چندسندی، نوار ابزارهای محبوب، کاغذ برداری A4 خط‌دار پهن، پنجره‌ی تنظیمات قلم و نوار ابزار شناور" width="100%" />
</p>
<p align="center" dir="rtl">
  <sub>محیط Dipion Reader روی ویندوز — تب‌های چندسندی، نوار ابزارهای محبوب، کاغذ برداری زنده (A4 Wide Ruled 8.5 mm)، پنل تنظیمات قلم با پیش‌نمایش زنده و نوار ابزار شیشه‌ای شناور.</sub>
</p>

---

<div dir="rtl">

**Dipion Reader** بازطراحی و پیاده‌سازی کامل جریان کار، مدل ابزارها و ساختار ذخیره‌سازی نرم‌افزار **PDF Annotator 10.0.0.1011** است که به‌جای پشته‌ی قدیمی، بسته و مختص ویندوزِ `Delphi VCL + PDF-XChange`، روی فناوری‌های مدرن و متن‌بازِ `React 19`، `PDF.js`، `pdf-lib` و پوسته‌ی دسکتاپ بومی `Tauri v2 + Rust` ساخته شده است.

زبان بصری پروژه — الهام‌گرفته از طراحی شیشه‌ای و دقیق *macOS Sequoia / iPadOS Freeform & Preview* — در فایل [`.impeccable.md`](./.impeccable.md) تعریف شده است: صفحه قهرمانِ صحنه است، تمام کنترل‌ها مانند ابزارهای شیشه‌ای نیمه‌شفاف چند میلی‌متر بالاتر از آن شناورند و هیچ چیز حواس کاربر را از سند پرت نمی‌کند.

---

## قابلیت‌ها

### ۱۹ ابزار حاشیه‌نویسی و طراحی روی صفحه

| دسته | ابزار | میانبر | شرح قابلیت |
|---|---|---|---|
| **ناوبری و انتخاب** | دست (Hand) | `H` | جابه‌جایی صفحه؛ نگه داشتن `Space` در هر ابزاری به‌طور موقت این حالت را فعال می‌کند. |
| | انتخاب (Select) | `V` | انتخاب، جابه‌جایی، تغییر اندازه، چرخش، قرینه‌سازی، گروه‌بندی (`Ctrl+G` / `Ctrl+Shift+G`) و هم‌ترازی؛ `Ctrl+A` همه حاشیه‌نویسی‌های صفحه را انتخاب می‌کند. |
| | کمند (Lasso) | `Q` | انتخاب آزاد روی خطوط جوهر و اشکال. |
| **رسم و متن** | قلم (Pen) | `P` | جوهر برداری حساس به فشار قلم با موتور محلی quadratic-ribbon؛ چسبندگی (snapping)، پاک‌کردن با خط‌خطی‌کردن سریع و نوشتن روی متن. |
| | هایلایتر (Highlighter) | `M` | ماژیک پهن نیمه‌شفاف با ویژگی‌های کاملاً مستقل (هرگز با قلم همگام‌سازی نمی‌شود). |
| | متن (Text) | `T` | جعبه‌متن درجا با رنگ پس‌زمینه، کادر، گوشه‌های گرد و استایل تایپوگرافی؛ `Ctrl+B/I/U` و `Ctrl+M` برای فیت‌کردن کادر. |
| | خط / فلش (Line / Arrow) | `L` / `A` | قفل زاویه‌ی ۱۵ درجه با `Shift` و ۱۰ نوع سر و دم فلش. |
| | مستطیل / بیضی | `R` / `O` | رنگ پرشدگی، شفافیت و خط‌چین؛ با `Shift` مربع و دایره‌ی دقیق. |
| | چندضلعی (Polygon) | `G` | کلیک برای افزودن رئوس، `Enter` برای بستن شکل و `Esc` برای لغو. |
| | اندازه‌گذاری (Dimension) | `D` | نمایش فاصله یا مساحت کالیبره‌شده با خطوط کمکی، مقیاس و واحد قابل ویرایش. |
| **دارایی‌ها و پاک‌کن** | مُهر (Stamp) | `S` | ۹۸ مُهر آماده در ۷ دسته به‌همراه مُهرهای سفارشی کاربر؛ کشیدن، تغییر اندازه، چرخش و قرینه‌سازی. |
| | پاک‌کن (Eraser) | `E` | حذف کامل حاشیه‌نویسی یا شکستن و پاک‌کردن بخشی از خط جوهر؛ پشتیبانی از پاک‌کردن با خط‌خطی سریع. |
| **ابزارهای دقیق و رسانه** | اندازه‌گیری (Measure) | `U` | فاصله، محیط، مساحت و زاویه با مقیاس کالیبره‌شده، تبدیل واحد و برچسب‌های مستقل از زوم. |
| | فرمول (Formula) | `F` | نوشتن فرمول‌های LaTeX با `KaTeX`، پیش‌نمایش زنده و امکان ویرایش پس از درج. |
| | برش (Crop) | `C` | برش غیرمخرب محدوده‌ی قابل نمایش صفحه که در خروجی و بازگشایی حفظ می‌شود. |
| | اسنپ‌شات (Snapshot) | `Shift+S` | کپی‌کردن بخشی از صفحه در کلیپ‌بورد، دانلود PNG یا ذخیره‌ی مستقیم به‌عنوان مُهر سفارشی. |
| | تصویر (Image) | `I` | درج تصاویر `PNG`، `JPEG`، `WebP` یا `SVG` و چسباندن مستقیم از کلیپ‌بورد. |

ابزارهای مکمل بهره‌وری:
- **نوار ابزارهای محبوب (Favourite Tools Dock)** — ۱۰ میانبر آماده و کاربردی به‌صورت پیش‌فرض (قلم آبی ۰٫۵ / ۱ / ۱٫۵ میلی‌متر، هایلایتر زرد/سبز/فیروزه‌ای/قرمز، خط آبی، فلش آبی، متن آبی) با قابلیت شخصی‌سازی و ذخیره‌سازی در فایل پشتیبان.
- **۶۱۷ پیش‌تنظیم ابزار (Presets)** — در ۲۱ گروه، جداشده از باندل اصلی به‌صورت JSON با بارگذاری تنبل (Lazy-loaded).
- **۹۸ مُهر استودیویی اورجینال** — وضعیت (۱۶)، اداری (۱۲)، تحصیلی (۱۶)، علامت‌ها (۱۶)، اعداد و حروف (۱۶)، اشاره‌گرها (۱۲) و اولویت (۱۰)، ساخته‌شده از آیکون‌های Lucide به‌صورت PNG شفاف ۴ برابر.

### اسناد، صفحات و عملکرد بالا

- **تب‌های چندسندی** با هشدار بستن تب‌های ذخیره‌نشده و لیست صفحات مستقل برای هر تب.
- **۴ حالت نمایش صفحه** — تک‌صفحه (`Ctrl+1`)، تک‌صفحه پیوسته (`Ctrl+2`)، دوصفحه پیوسته (`Ctrl+3`)، دوصفحه (`Ctrl+4`) و تفکیک صفحه‌ی جلد (`Ctrl+7`).
- **مدیریت صفحات** — جابه‌جایی ترتیب، کپی، چرخش، حذف و برش تکی صفحات.
- **ادغام فایل‌های PDF (Combine)** — ترکیب تب‌های باز (به‌جز Markdown) و فایل‌های PDF بیرونی با امکان مرتب‌سازی دلخواه.
- **۲۲ الگوی کاغذ برداری پارامتریک** در **۳ اندازه‌ی A4، Letter و A5** و **۴ رنگ جوهر** (خنثی، آبی، گرم، سبز) که همگی به‌صورت هندسه‌ی برداری زنده رسم می‌شوند:
  - *پایه:* سفید (Blank)، یادداشت سربرگ‌دار، نقطه‌چین ۵ و ۷ میلی‌متر
  - *خط‌دار:* باریک ۶، دانشجویی ۷، پهن ۸٫۵ میلی‌متر، حاشیه‌دار و دوحاشیه‌دار
  - *شطرنجی و فنی:* چهارخانه ۵ / ۷ / ۱۰ میلی‌متر، میلی‌متری ۱ میلی‌متر، مهندسی ۲ میلی‌متر، ایزومتریک و شش‌ضلعی ۶ میلی‌متر
  - *ساختاریافته:* کرنل (Cornell Notes)، صورت‌جلسه، چک‌لیست، برنامه‌ریز هفتگی، خطوط حامل موسیقی و استوری‌بورد
- **جست‌وجو در کل سند (`Ctrl+F`)** — با گزینه‌ی تطابق کلمه‌ی کامل در متن PDF، حاشیه‌نویسی‌ها و اسناد Markdown.
- **نشانک‌ها و فهرست مطالب (Bookmarks / Outline)** — خواندن فهرست PDFهای ورودی و حفظ نشانک‌های سفارشی در sidecar قابل ویرایش.
- **ذخیره‌سازی افزایشی ISO 32000-1 (دسکتاپ)** — بک‌اند Rust با استفاده از `lopdf::IncrementalDocument` فقط صفحات تغییریافته، حاشیه‌نویسی‌ها و sidecar را به انتهای فایل اضافه می‌کند؛ این کار سرعت ذخیره‌سازی را روی PDFهای سنگین به‌شدت بالا می‌برد و مصرف حافظه را پایین نگه می‌دارد (و در تغییرات ساختاری به‌صورت خودکار به خروجی کامل `pdf-lib` برمی‌گردد).
- **پخش جریانی محدوده‌ای PDF (دسکتاپ)** — پروتکل اختصاصی `pmpdf:` بایت‌های PDF را به‌صورت درخواستی به `PDF.js` می‌دهد تا فایل‌های حجیم بدون اشغال کل حافظه‌ی WebView فوراً باز شوند.
- **خروجی قابل ویرایش و مسطح (Flattened)** — در حالت قابل ویرایش، جوهر/متن/اشکال به‌صورت برداری همراه با کلید `/PDFMasterAnnotations` در کاتالوگ PDF نوشته می‌شوند؛ در حالت مسطح همه‌چیز درون درخت صفحات پخته می‌شود.

### استودیوی Markdown (بومی برای فارسی و RTL)

- **سه حالت نمایشگر، ویرایشگر و نمای دوتایی همگام (Split View)** برای فایل‌های `.md` و `.markdown` با همگام‌سازی نسبی اسکرول.
- **پشتیبانی کامل از GFM** — جداول، چک‌لیست‌های تعاملی (با کلیک تیک می‌خورند)، فرمول‌های درون‌خطی و بلوکی `KaTeX`، پاک‌سازی امنیتی با `DOMPurify`، بلوک‌های کد با دکمه‌ی کپی، شمارش زنده کلمات و تخمین زمان مطالعه.
- **هوشمند برای زبان فارسی** — تشخیص خودکار جهت راست‌به‌چپ (RTL) برای هر سند، ساخت شناسه‌ی تیترها (heading slug) با یکسان‌سازی `ي`/`ك` عربی به `ی`/`ک` فارسی و حفظ لینک‌های قدیمی فهرست مطالب.
- **بزرگ‌نمایی و خروجی** — زوم بین `50%` تا `250%` با `Ctrl`+اسکرول یا ژست لمسی (`Ctrl+0` برای بازنشانی)، ذخیره‌ی سورس با `Ctrl+S`، خروجی PDF صفحه‌بندی‌شده A4 یا بازکردن مستقیم آن در یک تب قابل حاشیه‌نویسی جدید.

### حالت ارائه، چاپ و پوسته‌ها

- **حالت ارائه (`Ctrl+Shift+P`)** — نمایش تمام‌صفحه‌ی سند با نوار پایین حداقلی برای جابه‌جایی بین صفحات.
- **چاپ (`Ctrl+P`)** — مسیر اختصاصی `@media print` که همه‌ی کنترل‌های رابط کاربری را پنهان کرده و سند را تمیز چاپ می‌کند.
- **سه پوسته‌ی شیشه‌ای** — روشن (Light)، تیره (Dark) و سپیا (Sepia) با تشخیص خودکار پوسته‌ی سیستم.
- **به‌روزرسانی خودکار امضاشده (دسکتاپ)** — بررسی نسخه‌ی جدید از GitHub Releases (`latest.json`)، نمایش پیشرفت دانلود داخل برنامه، نصب امن و راه‌اندازی مجدد خودکار.
- **تک‌نمونه بودن پنجره (Single-Instance)** — بازکردن فایل جدید به‌جای اجرای یک پنجره‌ی اضافه، پنجره‌ی فعلی را جلو می‌آورد و فایل را در تب جدید باز می‌کند.
- **پالت فرمان (`Ctrl+K`)** — دسترسی سریع صفحه‌کلیدی به ابزارها، دستورات و حالت‌های نمایش.

---

## نصب و نسخه‌های دسکتاپ

### دانلود نسخه‌های آماده (ویندوز، مک، لینوکس)

گردش کار GitHub Actions (`.github/workflows/release.yml`) با ایجاد هر تگ `v*`، نسخه‌های امضاشده را به‌صورت خودکار برای هر سه سیستم‌عامل می‌سازد:

| سیستم‌عامل | خروجی / نصب‌کننده | توضیحات |
|---|---|---|
| **ویندوز** | نصب‌کننده‌ی MSI / NSIS (`.exe`) | مبتنی بر WebView2 همراه با به‌روزرسانی خودکار. |
| **مک (macOS)** | باینری یونیورسال (`universal-apple-darwin`) | پشتیبانی هم‌زمان از Apple Silicon و Intel. |
| **لینوکس** | `AppImage` / `.deb` / `.rpm` (`ubuntu-22.04`) | مبتنی بر `libwebkit2gtk-4.1` و `rfd` با بک‌اند GTK3. |

آخرین نسخه را از صفحه‌ی [GitHub Releases](https://github.com/alrzfrscn/Dipion-Reader/releases) دریافت کنید.

### اجرای بدون نیاز به نصب و Rust روی ویندوز

فایل **`DipionReader-Desktop.cmd`** (اجراکننده‌ی `scripts/launch-desktop.ps1`) را اجرا کنید:
- اگر پوشه‌ی `dist/` وجود نداشته باشد یا قدیمی باشد، آن را می‌سازد (برای بازسازی اجباری از `-Rebuild` استفاده کنید)،
- سرور پیش‌نمایش Vite را روی `http://localhost:4173` بالا می‌آورد،
- برنامه را در یک پنجره‌ی بدون کادر Edge/Chrome با `--app` (اندازه `1440×900`) و پروفایل اختصاصی باز می‌کند،
- پس از بستن پنجره، سرور را به‌صورت خودکار متوقف می‌کند.

برای افزودن Dipion Reader به منوی **Open with** فایل‌های `.pdf` در ویندوز (بدون نیاز به دسترسی ادمین و بدون تغییر برنامه‌ی پیش‌فرض سیستم):

</div>

<div dir="ltr">

```powershell
powershell -ExecutionPolicy Bypass -File scripts\register-pdf-openwith.ps1
```

</div>

<div dir="rtl">

### نصب به‌صورت اپلیکیشن وب (PWA)

پروژه دارای `manifest.webmanifest` با حالت `display: standalone`، پشتیبانی از `window-controls-overlay` و آیکون‌های برداری/maskable است و مستقیماً از مرورگرهای مبتنی بر Chromium قابل نصب است.

---

## شروع سریع

### پیش‌نیازها

- **Node.js 20+** (در CI از Node 22 استفاده می‌شود)
- **Rust 1.88+** (فقط برای ساخت نسخه‌ی بومی دسکتاپ با Tauri)

### اجرا و توسعه در وب

</div>

<div dir="ltr">

```bash
npm install
npm run dev        # Development server at http://localhost:5173
npm run build      # Type-check (tsc -b) + production bundle in dist/
npm run preview    # Serve dist/ at http://localhost:4173
npm test           # Run 41 unit test files (447 tests) with Vitest
```

</div>

<div dir="rtl">

### توسعه و ساخت نسخه‌ی بومی دسکتاپ (Tauri v2)

</div>

<div dir="ltr">

```bash
# Linux only — install system dependencies first:
# sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf

npm install
npm run build
npx @tauri-apps/cli dev      # Launch desktop window wired to Vite on :5173
npx @tauri-apps/cli build    # Produce native installers for the current OS
```

</div>

<div dir="rtl">

تنظیمات دسکتاپ در [`src-tauri/tauri.conf.json`](./src-tauri/tauri.conf.json) قرار دارد (نام محصول **Dipion Reader**، شناسه `com.dipionreader.desktop`، ارتباط فایل برای `.pdf`، `.md` و `.markdown`، پنجره‌ی `1440×900` ماکسیمم‌شده با حداقل `1024×680`).

برای تولید مجدد آیکون‌ها پس از ویرایش لوگو از `python scripts/make_icons.py` (نیازمند Pillow) و برای بازسازی PNG مُهرهای استودیویی از `node scripts/generate-stamps.mjs` استفاده کنید.

---

## میانبرهای صفحه‌کلید

میانبرها بر اساس **کد فیزیکی کلید** (`event.code`) تشخیص داده می‌شوند؛ بنابراین حتی وقتی زبان صفحه‌کلید روی **فارسی** یا هر چیدمان غیرلاتین دیگری باشد، همه‌ی میانبرها بدون مشکل کار می‌کنند.

| بخش | میانبر ← عملکرد |
|---|---|
| **فایل** | `Ctrl+O` بازکردن · `Ctrl+S` ذخیره PDF قابل ویرایش / Markdown · `Ctrl+P` چاپ |
| **ویرایش** | `Ctrl+Z` واگرد · `Ctrl+Y` ازنو · `Ctrl+X` برش · `Ctrl+C` کپی · `Ctrl+V` چسباندن · `Ctrl+D` تکرار · `Ctrl+A` انتخاب همه · `Ctrl+G` گروه‌بندی · `Ctrl+Shift+G` لغو گروه · `Delete` حذف · کلیدهای جهت‌نما جابه‌جایی ظریف |
| **نما و جست‌وجو** | `Ctrl+K` پالت فرمان · `Ctrl+F` جست‌وجو · `Ctrl+,` تنظیمات · `Ctrl+Shift+P` ارائه · `0` فیت صفحه · `Ctrl+0` زوم ۱۰۰٪ |
| **چیدمان صفحه** | `Ctrl+1` تک‌صفحه · `Ctrl+2` تک‌صفحه پیوسته · `Ctrl+3` دوصفحه پیوسته · `Ctrl+4` دوصفحه · `Ctrl+7` صفحه‌ی جلد مجزا |
| **ابزارها** | `H` دست · `V` انتخاب · `Q` کمند · `P` قلم · `M` هایلایتر · `T` متن · `L` خط · `A` فلش · `R` مستطیل · `O` بیضی · `G` چندضلعی · `D` اندازه‌گذاری · `S` مُهر · `E` پاک‌کن · `U` اندازه‌گیری · `F` فرمول · `C` برش · `Shift+S` اسنپ‌شات · `I` تصویر |
| **ویرایش متن** | `Ctrl+B/I/U` ضخیم / مورب / زیرخط · `Ctrl+M` فیت کادر · `Ctrl+Enter` ثبت · `Esc` لغو |
| **کلیدهای ترکیبی** | `Shift` زاویه ۱۵ درجه / مربع / دایره · `Space` جابه‌جایی موقت صفحه · `Esc` لغو چندضلعی / اندازه‌گیری |

همه‌ی میانبرها در بخش **Settings → Shortcuts** قابل ویرایش هستند و سیستم تشخیص تداخل، بازنشانی تکی و ذخیره‌سازی در فایل پشتیبان را در بر دارد.

---

## قرارداد راه‌اندازی (مرورگر و دسکتاپ)

پارامترهای URL و آرگومان‌های خط فرمان دسکتاپ توسط یک پارسر مشترک و تست‌شده ([`src/lib/bootArgs.ts`](./src/lib/bootArgs.ts)) پردازش می‌شوند:

| هدف | پارامتر URL | آرگومان خط فرمان |
|---|---|---|
| کاغذ جدید عمودی | `?new=A4` | `--new "A4"` یا `/new:"A4"` |
| کاغذ جدید افقی | `?new=A4+Landscape` | `--new "A4 Landscape"` |
| الگوی دقیق کاغذ | `?new=A4+Squared+5+mm` | `--new "A4 Squared 5 mm"` |
| شروع در حالت ارائه | `?fullscreen=1` | `--fullscreen` |
| چاپ هنگام بازشدن | `?print=1` | `--print` |

- نام کاغذ به ساده‌ترین الگوی هم‌نام تبدیل می‌شود (`Blank` ← `Ruled` ← `Squared` ← `Grid`).
- پرچم‌های بولی مقادیر `1`، `true`، `yes`، `on` (و `0` / `no` برای خاموش) را می‌پذیرند.
- قالب‌های `--flag`، `/flag` و `flag=value` پشتیبانی می‌شوند.

---

## مقایسه‌ی PDF Annotator 10 با Dipion Reader

بررسی معماری `PDF Annotator 10.0.0.1011` نشان داد که این نرم‌افزار ترکیبی از `Delphi VCL + DevExpress`، موتور بسته‌ی **PDF-XChange Editor SDK 10.8.4.409** (فایل DLL به حجم ۴۱٫۵ مگابایت)، `ImageEn 8.1.5.0` و یک فایل اجرایی فشرده‌شده با MPRESS است (مجموعاً ۹۳٫۹ مگابایت، یک فایل XML بالای ۸ مگابایت هنگام اجرا، و ذخیره‌سازی حاشیه‌نویسی‌ها به‌صورت تصویر رستر با DPI ثابت).

Dipion Reader جریان کار، پیش‌تنظیم‌ها، مدل اندازه‌گیری و میانبرها را حفظ کرده و هم‌زمان به معماری برداری، متن‌باز و چندپلتفرمه مهاجرت کرده است:

| معیار | PDF Annotator 10.0.0.1011 | Dipion Reader 1.0.0 |
|---|---|---|
| **پلتفرم‌ها** | فقط ویندوز (x86/x64) | ویندوز، مک (یونیورسال)، لینوکس، وب و PWA |
| **رابط کاربری** | Delphi VCL + DevExpress با آیکون‌های بیتی | React 19 + Tailwind CSS 4، آیکون‌های Lucide، توکن‌های شیشه‌ای |
| **موتور PDF** | PDF-XChange Editor SDK (متن‌بسته، GDI) | PDF.js 6 (نمایش) + pdf-lib 1.17 (خروجی) + `lopdf` 0.47 (ذخیره‌ی افزایشی Rust) |
| **مدل حاشیه‌نویسی** | تصویر رستر شفاف هنگام ذخیره | هندسه‌ی برداری و تصاویر در قالب محتوای برداری PDF |
| **کیفیت خروجی** | وابسته به DPI انتخابی (۷۲ تا ۱۲۰۰) | برداری و مستقل از زوم؛ تصاویر با کیفیت اصلی |
| **ذخیره‌سازی افزایشی** | فرمت اختصاصی + عملیات «melt» | استاندارد ISO 32000-1 در Rust + بازگشت خودکار به خروجی کامل |
| **حجم برنامه** | ۹۳٫۹ مگابایت (۱۸ فایل + بسته‌های زبان) | ۲٫۹۳ مگابایت JS در ۱۴ چانک (کل `dist/` حدود ۶٫۴۴ مگابایت) |
| **پیش‌تنظیم ابزارها** | ۶۱۷ مورد در XML حدود ۸٫۷ مگابایتی | ۶۱۷ مورد در ۲۱ گروه به‌صورت JSON با بارگذاری تنبل |
| **مُهرها** | GIF کدگذاری‌شده با hex داخل XML | ۹۸ مُهر PNG شفاف ۴ برابر + مُهرهای سفارشی کاربر |
| **الگوهای کاغذ** | ۱۲۹ قالب XML | ۲۲ الگوی برداری پارامتریک × ۳ اندازه × ۴ رنگ جوهر |
| **Markdown** | پشتیبانی نمی‌شود | نمایشگر، ویرایشگر و نمای دوتایی همگام با RTL فارسی و KaTeX |
| **پوسته‌ها** | مبتنی بر پوسته ویندوز | روشن، تیره و سپیا (شیشه‌ای) |
| **به‌روزرسانی** | ویزارد داخلی | به‌روزرسان امضاشده از GitHub Releases + استقرار وب |

---

## معماری پروژه

### پشته‌ی فناوری

| لایه | فناوری‌ها |
|---|---|
| **رابط کاربری** | React 19، Tailwind CSS 4، Lucide Icons، فونت Inter Variable |
| **مدیریت وضعیت** | Zustand 5 (`useDocStore`، `useToolStore`، `useAnnotationStore`، `useUIStore`، `useFavoritesStore`، `useContextMenuStore`) |
| **خواندن و رندر PDF** | PDF.js 6 (`pdfjs-dist`) + پروتکل محدوده‌ای `pmpdf:` (دسکتاپ) |
| **نوشتن و خروجی PDF** | pdf-lib 1.17 (داخل Web Worker) + ذخیره‌سازی افزایشی Rust `lopdf` 0.47 |
| **جوهر برداری** | موتور محلی quadratic-ribbon (`src/lib/ink.ts`) بدون وابستگی خارجی |
| **Markdown و ریاضی** | `marked` 18، `DOMPurify` 3.5، `katex` 0.19 |
| **پوسته‌ی دسکتاپ** | Tauri v2، Rust 1.88+، `rfd` 0.17 (GTK3 روی لینوکس)، افزونه‌های single-instance و updater |
| **ساخت و تست** | Vite 8، TypeScript 7، Vitest 5 (jsdom) |

### ساختار پوشه‌ها

</div>

<div dir="ltr">

```text
src/
├── App.tsx                    # Shell: layout, shortcut router, boot args, autosave, export
├── components/
│   ├── TopBar, Sidebar, ToolBar, FavoriteToolsBar, Inspector, StatusLine, ZoomPill
│   ├── CombineModal, CommandPalette, ContextMenu, SearchBar, SettingsModal
│   ├── NewDocumentModal, MarkdownViewport, PresentationBar, UpdatePopup
│   ├── PresetGallery, StampGallery, StampLibrary, EmptyWorkspace
│   ├── canvas/
│   │   ├── PaperViewport      # Pan/zoom/fit, virtualized page stage, layout modes
│   │   ├── PaperSheet         # Live SVG paper drawn from millimetre primitives
│   │   ├── PdfBackground      # Rasterised PDF source page layer
│   │   ├── AnnotationLayer    # Drawing, selection, snapshot, and tool dispatch
│   │   ├── SelectionOverlay   # Transform handles & mini action bar
│   │   ├── TextView/Editor, FormulaView/Editor
│   │   └── MeasureOverlay, CropOverlay, SnapshotBar
│   └── ui/                    # Shared chips, selects, switches, custom color picker
├── stores/                    # Zustand 5 state stores
├── lib/
│   ├── pdfEngine, pdfWorker, pdfWorkerClient, incrementalSave, combine
│   ├── annotationTypes, annotationGeometry, annotationSanitize, arrowGeometry
│   ├── textLayout, textFonts, bidi, ink, paper, pageLayout, pageUtils
│   ├── markdown, formula, formulaRaster, measure, customStamps, stampCatalog
│   ├── pdfSearch, searchText, bookmarks, presets, tools, sync, images, raster
│   └── storage, autoSave, save, nativeFiles, openFiles, prefs, shortcuts, bootArgs, updater
└── data/                      # 617 presets, 21 groups, 98 stamps, 22 paper layouts

src-tauri/
├── src/
│   ├── main.rs                # Tauri commands, pmpdf: protocol, single-instance, file registry
│   └── pdf_incremental.rs     # ISO 32000-1 incremental save via lopdf
├── tauri.conf.json            # Bundle, CSP, file associations, updater config
└── Cargo.toml                 # Rust dependencies & platform targets

scripts/
├── launch-desktop.ps1         # Windows zero-dependency Chromium app launcher
├── register-pdf-openwith.ps1  # Windows per-user "Open with" registration
├── make_icons.py              # Regenerate app & bundle icons (Pillow)
└── generate-stamps.mjs        # Generate 98 studio stamp PNGs from Lucide glyphs

public/                        # manifest.webmanifest, sw.js, boot-guard.js, icons, stamps
.github/workflows/release.yml  # Cross-platform CI build & signed Tauri release pipeline
```

</div>

<div dir="rtl">

### ذخیره‌سازی و پشتیبان‌گیری از فضای کاری

| لایه | مسیر / کلید | محتوا |
|---|---|---|
| **IndexedDB** | `dipion-reader` ← `workspace` | متادیتای فضای کاری + رکورد مستقل هر تب (صفحات و حاشیه‌نویسی‌ها) |
| **IndexedDB** | `dipion-reader` ← `pdf-blobs` | بایت‌های PDFهای ورودی (جدا از تغییرات ساختاری) |
| **`localStorage`** | `pm.customStamps`، `pm.measure.scales`، `pm.measure.scale`، `pm.shortcuts`، `pm.prefs`، `pm.favoriteTools`، `pa.theme` | مُهرهای سفارشی، مقیاس‌ها، میانبرها، تنظیمات، ابزارهای محبوب و پوسته |
| **Sidecar داخل PDF** | کلید کاتالوگ `/PDFMasterAnnotations` (`pm1:` + base64 JSON) | نقشه‌ی صفحات، حاشیه‌نویسی‌ها، `baseByteLength` و نشانک‌ها |
| **فایل پشتیبان** | `*.pmbackup.json` (نسخه ۲) | نسخه‌ی کامل از همه‌ی تب‌ها، حاشیه‌نویسی‌ها و تنظیمات استودیو |

فایل‌های پشتیبان نسخه‌ی ۱ (فقط تب‌ها) همچنان قابل بازیابی هستند و تنظیمات موجود را دست‌نخورده نگه می‌دارند.

---

## تست و راستی‌آزمایی

| بررسی | دستور | وضعیت |
|---|---|---|
| **بررسی تایپ و بیلد** | `npm run build` | `tsc -b && vite build` |
| **تست‌های واحد (TS)** | `npm test` | **۴۱ فایل تست، ۴۴۷ تست موفق** |
| **تست‌های واحد (Rust)** | `cargo test` (در `src-tauri`) | ۳۷ تست (`25` در `main.rs` و `12` در `pdf_incremental.rs`) |
| **بررسی پوسته‌ی Tauri** | `cargo check` (در `src-tauri`) | کامپایل تمیز با Rust 1.88+ |

---

## محدودیت‌های شناخته‌شده

- **خروجی فرمول به‌صورت رستر است.** `KaTeX` به استایل‌ها و فونت‌هایی نیاز دارد که در سند ایزوله‌ی SVG در دسترس نیستند؛ بنابراین فرمول‌ها در خروجی به‌صورت PNG شفاف با کیفیت بالا رندر می‌شوند، در حالی که جعبه‌های متن برداری باقی می‌مانند.
- **خروجی PDF از Markdown صفحه‌به‌صفحه رستر می‌شود.** این روش باعث حفظ دقیق حروف‌چینی فارسی، جداول و فرمول‌ها می‌شود، اما متن خروجی قابل انتخاب نیست و فایل `.md` به‌عنوان منبع اصلی و قابل ویرایش باقی می‌ماند.
- **چاپ** از مسیر `@media print` مرورگر استفاده می‌کند و صفحات با حداقل ضریب ۲× رستر می‌شوند تا کیفیت چاپ حفظ شود.
- **اسنپ‌شات** برای صفحات PDF که هنوز کامل رندر نشده‌اند به‌صورت بهترین تلاش (best-effort) عمل می‌کند.
- **موتورهای دسکتاپ** مبتنی بر Chromium/WebKit هستند (WebView2 در ویندوز، WKWebView در مک و WebKitGTK در لینوکس)؛ اجرای وب در Safari و Firefox آزمایش نشده است.
- **بخش‌های فشرده‌ی فایل‌های قدیمی** — اسکن سریع بایت خام کلید `/PDFMasterAnnotations` را تنها در بخش‌های غیرفشرده پیدا می‌کند؛ فایل‌های قدیمی فشرده ممکن است بدون داده‌ی حاشیه‌نویسی قابل ویرایش باز شوند.

---

## اسناد مرتبط

- [`.impeccable.md`](./.impeccable.md) — جهت‌گیری طراحی، توکن‌های رنگ، مقیاس تایپوگرافی، قوانین شیشه و گرامر کامپوننت‌ها.
- [`README.md`](./README.md) — مستندات کامل به زبان انگلیسی.

</div>

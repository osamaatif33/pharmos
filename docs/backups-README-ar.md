# نسخ PharmOS الاحتياطية

الريبو ده بيحتوي على أدوات النسخ الاحتياطي والاسترجاع لقاعدة بيانات PharmOS (Postgres على Neon)،
وعليه نسخة واحدة على الأقل من قاعدة البيانات.

## إيه اللي بيتحفظ
كل نسخة بتطلع في ملفين:

| الملف | إيه فيه |
| --- | --- |
| `pharmos-YYYYMMDD-HHMM.dump` أو `pharmos-YYYYMMDD-HHMM.tar.gz` | البيانات نفسها (pg_dump كامل، أو CSV لكل جدول لو إصدار العميل أقدم من السيرفر) |
| `pharmos-YYYYMMDD-HHMM.manifest.txt` | وقت النسخة، إصدار السيرفر، عدد الجداول، عدد صفوف كل جدول، حجم الملف، و**sha256** |

بنحتفظ بآخر **7 نسخ**، والأقدم بيتمسح أوتوماتيك.

## إزاي نعمل نسخة
```bash
DATABASE_URL='postgres://...' ./scripts/backup.sh backups
```
بعدين:
```bash
cd backups && git add -A && git commit -m "backup $(date -Iminutes)" && git push
```

## إزاي نرجّع النسخة (Restore) — خطوات بالترتيب
1. **قاعدة جديدة فاضية**: اعمل قاعدة Postgres جديدة (Neon: New Project أو فرع جديد). متستخدمش نفس القاعدة اللي شغالة.
2. **إثبات سلامة الملف** (اختياري بس مستحسن): قارن
   ```bash
   sha256sum backups/pharmos-YYYYMMDD-HHMM.tar.gz
   ```
   بالـ`sha256` المكتوب في `manifest.txt` لنفس النسخة. لو مختلفين، الملف تلف — استخدم النسخة اللي قبلها.
3. **رجّع البيانات**:
   ```bash
   DATABASE_URL='postgres://...القاعدة-الجديدة...' ./scripts/restore.sh backups/pharmos-YYYYMMDD-HHMM.tar.gz
   ```
   السكربت بيعمل 3 حاجات: يبني الـschema من `prisma/schema.prisma` (المصدر الرسمي للشكل)، يحمّل البيانات
   بترتيب يحترم المفاتيح الأجنبية، ويطبع عدد صفوف كل جدول في الآخر.
4. **طابق الأرقام**: عدد صفوف الجداول المهمة (Product, Sale, Patient, Batch, User, StockMovement) لازم يساوي
   الأرقام اللي في `manifest.txt`. لو مختلف، متكملش.
5. **وصّل التطبيق**: غيّر `DATABASE_URL` في Render (Environment) للقاعدة المسترجعة، واعمل Manual Deploy.
6. **اتأكد**: افتح `/api/v1/meta/health` — لازم يرجع `status: ok` و`migrations` أكبر من صفر، وبعدين ادخل بالحساب وشوف
   آخر الفواتير والتقارير.

## ملاحظات
- الـschema بيتعمل من `prisma/schema.prisma`، فالملفات دي بيانات بس. عشان كده لازم تسترجع من نفس إصدار الكود
  (أو أحدث) اللي اتعملت بيه النسخة.
- النسخ دي فيها بيانات مرضى (ديمو حاليًا). الريبو **خاص**، ومتشاركش اللينك.
- كلمة سر القاعدة مش موجودة هنا ولا في أي ملف في الريبو — موجودة في Render Environment بس.

-- ลบคอลัมน์ที่ซ้ำซ้อน (เฟส 2a)
--  - Department.department_name: ค่าตรงกับ name ทุกแถว (ตรวจแล้ว 19/19) → ใช้ name อย่างเดียว
--  - User.division: ข้อความพิมพ์เอง → คำนวณจากโหนด DIVISION ในผังองค์กรแทน
-- Production: deploy โค้ดใหม่ก่อน แล้วค่อยรัน migration นี้ (โค้ดเก่ายังอ่านสองคอลัมน์นี้อยู่)
-- และสำรองค่าเดิมไว้ก่อนรัน

-- AlterTable
ALTER TABLE "Department" DROP COLUMN "department_name";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "division";

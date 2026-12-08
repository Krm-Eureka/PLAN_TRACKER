/**
 * แทน '@aws-sdk/client-s3' ตอน bundle (next.config.ts → turbopack.resolveAlias)
 * unzipper >= 0.12 (มากับ exceljs) require โมดูลนี้ใน Open.s3_v3() ซึ่งแอปไม่เคยเรียก
 * — ไม่ติดตั้ง AWS SDK ทั้งก้อนเพื่อโค้ดที่ไม่ได้ใช้ ถ้าถูกเรียกจริงให้ล้มทันทีแทนที่จะเงียบ
 */
const unsupported = (): never => {
  throw new Error("@aws-sdk/client-s3 is not bundled in this app (unzipper S3 source is not supported)");
};

export class GetObjectCommand {
  constructor() {
    unsupported();
  }
}

export class HeadObjectCommand {
  constructor() {
    unsupported();
  }
}

import { decryptSecret } from '../utils/cryptoVault';
import { getR2TenantContext, setR2TenantContext } from '../core/r2TenantContext';

export { setR2TenantContext };

export interface BusinessLicenseOcrResult {
  success: boolean;
  bizRegNo?: string;
  companyName?: string;
  representative?: string;
  openingDate?: string;
  address?: string;
  headOfficeAddress?: string;
  bizType?: string;
  bizItem?: string;
  taxEmail?: string;
  repContact?: string;
  isCorporate?: boolean;
  previewImageDataUrl?: string;
  error?: string;
}

async function uploadImageToTenantR2(
  keyPrefix: string,
  defaultName: string,
  fileName: string,
  dataUrl: string
): Promise<string> {
  try {
    const r2Context = getR2TenantContext();
    const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '.jpg');
    const key = `${keyPrefix}_${Date.now()}_${safeName || defaultName}`;
    const r2 = r2Context.r2Config;
    const rawSecret = r2?.r2SecretAccessKey?.trim();
    const secretAccessKey = rawSecret
      ? (rawSecret.startsWith('__EBRO_ENC__v1__') ? decryptSecret(rawSecret) : rawSecret)
      : undefined;

    const res = await fetch('/api/r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upload',
        tenantId: r2Context.tenantId,
        tenantCode: r2Context.tenantCode,
        accountId: r2?.r2AccountId?.trim() || undefined,
        bucketName: r2?.r2BucketName?.trim() || undefined,
        accessKeyId: r2?.r2AccessKeyId?.trim() || undefined,
        secretAccessKey,
        publicDomain: r2?.r2PublicDomain?.trim() || undefined,
        key,
        base64Content: base64Part,
        contentType: 'image/jpeg',
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        success?: boolean;
        publicUrl?: string;
        url?: string;
      };
      if (json.success) {
        return (
          json.publicUrl ||
          json.url ||
          `/api/r2?action=download&key=${encodeURIComponent(key)}&tenantCode=${encodeURIComponent(r2Context.tenantCode)}`
        );
      }
    }
  } catch {
    // R2 미설정 또는 업로드 실패 시 DataURL 폴백 사용
  }
  return dataUrl;
}

export async function uploadBusinessLicenseImageToR2(
  fileName: string,
  dataUrl: string
): Promise<string> {
  return uploadImageToTenantR2('fl_partners/bizcert', 'license.jpg', fileName, dataUrl);
}

export function formatBizRegNo(raw: string): string {
  if (!raw) return '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
  }
  return raw.trim();
}

async function processImageFile(file: File, maxDim = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('파일 읽기에 실패했습니다.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('이미지 변환에 실패했습니다.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(e.target?.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = String(e.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

async function processPdfFile(file: File): Promise<{ base64Image: string; textHint: string }> {
  const pdfjsMod: any = await import('pdfjs-dist');
  const pdfjs: any = pdfjsMod?.getDocument ? pdfjsMod : pdfjsMod?.default || pdfjsMod;
  const ver = pdfjs.version || '3.11.174';
  if (
    typeof window !== 'undefined' &&
    pdfjs.GlobalWorkerOptions &&
    !pdfjs.GlobalWorkerOptions.workerSrc
  ) {
    pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${ver}/pdf.worker.min.js`;
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: arrayBuffer,
    cMapUrl: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${ver}/cmaps/`,
    cMapPacked: true,
  });
  const pdfDoc = await loadingTask.promise;
  const page = await pdfDoc.getPage(1);

  let textHint = '';
  try {
    const textContent = await page.getTextContent();
    textHint = (textContent.items as any[]).map((item) => item.str).join(' ');
  } catch {
    // ignore text extraction failure
  }

  const baseViewport = page.getViewport({ scale: 1.0 });
  const maxPageDim = Math.max(baseViewport.width, baseViewport.height, 1);
  const scale = Math.min(1.8, 1600 / maxPageDim);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('캔버스 생성 실패');
  }

  await page.render({ canvasContext: ctx, viewport }).promise;
  const base64Image = canvas.toDataURL('image/jpeg', 0.85);
  return { base64Image, textHint };
}

export async function uploadBankbookImageToR2(
  fileName: string,
  dataUrl: string
): Promise<string> {
  return uploadImageToTenantR2('fl_partners/bankbook', 'bankbook.jpg', fileName, dataUrl);
}

export interface BankbookOcrResult {
  success: boolean;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  previewImageDataUrl?: string;
}

export async function analyzeBankbookFile(file: File): Promise<BankbookOcrResult> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  let imageBase64 = '';
  let textHint = '';

  if (isPdf) {
    const pdfProcessed = await processPdfFile(file);
    imageBase64 = pdfProcessed.base64Image;
    textHint = pdfProcessed.textHint;
  } else {
    imageBase64 = await processImageFile(file, 1600);
  }

  let data: any = null;
  const tenantCtx = getR2TenantContext();
  try {
    const res = await fetch('/api/vision-ocr', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': tenantCtx.tenantId,
        'x-tenant-code': tenantCtx.tenantCode,
      },
      body: JSON.stringify({
        tenantId: tenantCtx.tenantId,
        tenantCode: tenantCtx.tenantCode,
        taskType: 'BANKBOOK',
        imageBase64,
        textHint: textHint || undefined,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        data = json.data;
      }
    }
  } catch {
    data = null;
  }

  const bankName = data?.bankName ? String(data.bankName).trim() : '';
  const bankAccount = data?.bankAccount ? String(data.bankAccount).trim() : '';
  const bankHolder = data?.bankHolder ? String(data.bankHolder).trim() : '';
  const hasAny = Boolean(bankName || bankAccount || bankHolder);

  return {
    success: hasAny,
    bankName,
    bankAccount,
    bankHolder,
    confidence: hasAny ? 'HIGH' : 'LOW',
    previewImageDataUrl: imageBase64 || undefined,
  };
}

export async function analyzeBusinessLicenseFile(file: File): Promise<BusinessLicenseOcrResult> {
  try {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    let imageBase64 = '';
    let textHint = '';

    if (isPdf) {
      const pdfProcessed = await processPdfFile(file);
      imageBase64 = pdfProcessed.base64Image;
      textHint = pdfProcessed.textHint;
    } else {
      imageBase64 = await processImageFile(file, 1600);
    }

    let data: any = null;
    let serverError = '';
    const tenantCtx = getR2TenantContext();
    try {
      const res = await fetch('/api/vision-ocr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-id': tenantCtx.tenantId,
          'x-tenant-code': tenantCtx.tenantCode,
        },
        body: JSON.stringify({
          tenantId: tenantCtx.tenantId,
          tenantCode: tenantCtx.tenantCode,
          taskType: 'BUSINESS_LICENSE',
          imageBase64,
          textHint: textHint || undefined,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          data = json.data;
        } else if (json.error) {
          serverError = String(json.error);
        }
      }
    } catch {
      data = null;
    }

    if (!data) {
      return {
        success: false,
        previewImageDataUrl: imageBase64 || undefined,
        error: serverError || '사업자등록증 판독에 실패했습니다.',
      };
    }

    const cleanBizNo = formatBizRegNo(data.bizRegNo || '');

    return {
      success: true,
      bizRegNo: cleanBizNo || undefined,
      companyName: data.companyName ? String(data.companyName).trim() : undefined,
      representative: data.representative ? String(data.representative).trim() : undefined,
      openingDate: data.openingDate ? String(data.openingDate).trim() : undefined,
      address: data.address ? String(data.address).trim() : undefined,
      headOfficeAddress: data.headOfficeAddress ? String(data.headOfficeAddress).trim() : undefined,
      bizType: data.bizType ? String(data.bizType).trim() : undefined,
      bizItem: data.bizItem ? String(data.bizItem).trim() : undefined,
      taxEmail: data.taxEmail ? String(data.taxEmail).trim() : undefined,
      repContact: data.repContact ? String(data.repContact).trim() : undefined,
      isCorporate: typeof data.isCorporate === 'boolean' ? data.isCorporate : undefined,
      previewImageDataUrl: imageBase64 || undefined,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : '사업자등록증 처리 중 오류가 발생했습니다.',
    };
  }
}

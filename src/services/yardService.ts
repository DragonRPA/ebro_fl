import {
  DEFAULT_TENANT_ID,
  camelToSnakeRow,
  execDbMutation,
  flSupabase,
  newId,
} from '../core/supabase';
import type { FlYard, TenantProfile } from '../types/domain';

export function resolveMainYard(yards: FlYard[]): FlYard | null {
  const activeYards = (yards || []).filter((y) => y.isActive !== false);
  return activeYards.find((y) => y.isMain) || activeYards[0] || (yards || [])[0] || null;
}

export function resolveMainYardName(
  yards: FlYard[],
  tenantProfile?: Pick<TenantProfile, 'displayName'> | null
): string {
  const main = resolveMainYard(yards);
  if (main?.name) return main.name;
  return tenantProfile?.displayName ? `${tenantProfile.displayName} 주기장` : '본사 주기장';
}

export function buildYardNameOptions(yards: FlYard[], currentValue?: string | null): string[] {
  const active = (yards || [])
    .filter((y) => y.isActive !== false)
    .sort((a, b) => {
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
      return (a.yardCode || '').localeCompare(b.yardCode || '', 'ko');
    });
  const names = active.map((y) => y.name);
  const cur = String(currentValue || '').trim();
  if (cur && !names.includes(cur)) {
    names.push(cur);
  }
  return names;
}

/**
 * 테넌트에 등록된 주기장이 0건인 경우 본사 사업장 주소를 기반으로 기본 주(main) 주기장 1건을 자동 생성한다.
 */
export async function ensureTenantDefaultMainYard(
  tenantProfile: TenantProfile,
  existingYards: FlYard[]
): Promise<FlYard[]> {
  if (existingYards.length > 0) return existingYards;
  const tenantId = tenantProfile.id || DEFAULT_TENANT_ID;
  const nowIso = new Date().toISOString();
  const defaultYard: FlYard = {
    id: `YARD-MAIN-${tenantId.replace(/^tenant-/i, '').toUpperCase()}`,
    tenantId,
    yardCode: 'YARD-01',
    name: '본사 주기장',
    address: tenantProfile.businessAddress || '',
    isMain: true,
    isActive: true,
    memo: '본사 사업장 기본 주기장',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  try {
    await flSupabase.from('yards').upsert(camelToSnakeRow({ ...defaultYard }), {
      onConflict: 'id',
    });
    return [defaultYard];
  } catch {
    return [defaultYard];
  }
}

export async function createYardRecord(params: {
  tenantId: string;
  yardCode: string;
  name: string;
  address?: string;
  isMain: boolean;
  memo?: string;
  existingYards: FlYard[];
}): Promise<FlYard> {
  const cleanName = params.name.trim();
  const cleanCode =
    params.yardCode.trim() || `YARD-${String(params.existingYards.length + 1).padStart(2, '0')}`;
  if (!cleanName) {
    throw new Error('주기장 명칭을 입력해 주세요.');
  }
  const nowIso = new Date().toISOString();
  const shouldBeMain = params.isMain || params.existingYards.length === 0;

  if (shouldBeMain) {
    await execDbMutation('기존 주 주기장 해제', () =>
      flSupabase
        .from('yards')
        .update({ is_main: false, updated_at: nowIso })
        .eq('is_main', true)
    );
  }

  const rec: FlYard = {
    id: newId('YARD'),
    tenantId: params.tenantId || DEFAULT_TENANT_ID,
    yardCode: cleanCode,
    name: cleanName,
    address: params.address?.trim() || '',
    isMain: shouldBeMain,
    isActive: true,
    memo: params.memo?.trim() || null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await execDbMutation('주기장 신규 등록', () =>
    flSupabase.from('yards').insert(camelToSnakeRow({ ...rec }))
  );
  return rec;
}

export async function updateYardRecord(params: {
  yard: FlYard;
  yardCode: string;
  name: string;
  address?: string;
  isMain: boolean;
  isActive: boolean;
  memo?: string;
  existingYards: FlYard[];
}): Promise<void> {
  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error('주기장 명칭을 입력해 주세요.');
  }
  const nowIso = new Date().toISOString();

  if (params.yard.isMain && !params.isMain) {
    const otherActive = params.existingYards.find(
      (y) => y.id !== params.yard.id && y.isActive !== false
    );
    if (!otherActive) {
      throw new Error('최소 1개의 주 주기장이 필요합니다. 다른 주기장을 주 주기장으로 먼저 지정해 주세요.');
    }
  }

  if (params.isMain && !params.yard.isMain) {
    await execDbMutation('기존 주 주기장 해제', () =>
      flSupabase
        .from('yards')
        .update({ is_main: false, updated_at: nowIso })
        .eq('is_main', true)
    );
  }

  await execDbMutation('주기장 정보 수정', () =>
    flSupabase
      .from('yards')
      .update(
        camelToSnakeRow({
          yardCode: params.yardCode.trim() || params.yard.yardCode,
          name: cleanName,
          address: params.address?.trim() || '',
          isMain: params.isMain,
          isActive: params.isMain ? true : params.isActive,
          memo: params.memo?.trim() || null,
          updatedAt: nowIso,
        })
      )
      .eq('id', params.yard.id)
  );
}

export async function setMainYardRecord(targetYardId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await execDbMutation('기존 주 주기장 해제', () =>
    flSupabase
      .from('yards')
      .update({ is_main: false, updated_at: nowIso })
      .eq('is_main', true)
  );
  await execDbMutation('주 주기장 지정', () =>
    flSupabase
      .from('yards')
      .update({ is_main: true, is_active: true, updated_at: nowIso })
      .eq('id', targetYardId)
  );
}

export async function deleteYardRecord(yard: FlYard): Promise<void> {
  if (yard.isMain) {
    throw new Error('주 주기장은 삭제할 수 없습니다. 다른 주기장을 주 주기장으로 변경한 뒤 삭제해 주세요.');
  }
  await execDbMutation('주기장 삭제', () =>
    flSupabase.from('yards').delete().eq('id', yard.id)
  );
}
